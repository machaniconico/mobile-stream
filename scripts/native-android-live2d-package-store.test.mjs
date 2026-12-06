import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = join(repoRoot, "android/app/src/main/cpp");

const hostRunner = String.raw`
#include "Live2DPackageStorePosix.hpp"

#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <functional>
#include <fcntl.h>
#include <iostream>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>

namespace fs = std::filesystem;
using namespace live2d::package_store;

void check(bool condition, const std::string& message) {
    if (!condition) throw std::runtime_error(message);
}

template <typename Function>
void expectFailure(Function&& function, const std::string& text = "") {
    try {
        function();
    } catch (const std::exception& error) {
        if (!text.empty()) check(std::string(error.what()).find(text) != std::string::npos,
                                 "unexpected error: " + std::string(error.what()));
        return;
    }
    throw std::runtime_error("expected failure");
}

std::string packageName(const std::string& safe) {
    return "live2d-package-" + safe + "-00000000-0000-4000-8000-000000000001";
}

void writeAll(int fd, const std::string& data) {
    std::size_t offset = 0;
    while (offset < data.size()) {
        const ssize_t count = ::write(fd, data.data() + offset, data.size() - offset);
        check(count > 0, "test write failed");
        offset += static_cast<std::size_t>(count);
    }
}

std::shared_ptr<Transaction> committed(Lease& lease, const std::string& safe) {
    auto transaction = createTransaction(lease, packageName(safe));
    ensureDirectory(*transaction, "models");
    const int fd = openNewFile(*transaction, "models/avatar.model3.json");
    writeAll(fd, "{}");
    close(fd);
    sealFile(*transaction, "models/avatar.model3.json", 2);
    commit(*transaction);
    return transaction;
}

void testTransactionLedger(const fs::path& parent) {
    auto lease = acquire(parent.string(), "assets");
    auto transaction = createTransaction(*lease, packageName("ledger"));
    ensureDirectory(*transaction, "models");
    const int fd = openNewFile(*transaction, "models/avatar.model3.json");
    writeAll(fd, "{}");
    close(fd);
    expectFailure([&] { readFile(*transaction, "models/avatar.model3.json", 16); }, "not sealed");
    expectFailure([&] { commit(*transaction); });
    sealFile(*transaction, "models/avatar.model3.json", 2);
    const auto bytes = readFile(*transaction, "models/avatar.model3.json", 16);
    check(std::string(bytes.begin(), bytes.end()) == "{}", "sealed read mismatch");
    commit(*transaction);

    const auto stats = storedPackageStats(*lease);
    check(stats.committedCount == 1 && stats.totalBytes > 2, "committed stats mismatch");
    scavenge(*lease);
    check(fs::exists(parent / "assets" / packageName("ledger") / ".live2d-package-committed-v1"),
          "committed package was not retained");
    release(*lease);
}

void testCommitPublicationFailure(const fs::path& parent) {
    auto lease = acquire(parent.string(), "assets");
    const auto before = storedPackageStats(*lease).committedCount;
    auto transaction = createTransaction(*lease, packageName("post-marker-failure"));
    const int fd = openNewFile(*transaction, "avatar.model3.json");
    writeAll(fd, "{}");
    close(fd);
    sealFile(*transaction, "avatar.model3.json", 2);
    setAfterCommitMarkerHook([] { throw std::runtime_error("injected after commit marker"); });
    expectFailure([&] { commit(*transaction); }, "injected after commit marker");
    setAfterCommitMarkerHook({});
    check(verifyCommittedPublication(*transaction),
          "post-marker publication did not pass full verification");
    abort(*transaction);
    closeTransaction(*transaction);
    check(fs::exists(parent / "assets" / packageName("post-marker-failure") /
                     ".live2d-package-committed-v1"),
          "post-marker failure lost committed publication");
    check(storedPackageStats(*lease).committedCount == before + 1,
          "post-marker failure was not counted as committed");
    scavenge(*lease);
    check(fs::exists(parent / "assets" / packageName("post-marker-failure")),
          "scavenge removed post-marker committed package");

    auto substituted = createTransaction(*lease, packageName("post-marker-substitution"));
    const int substitutedFd = openNewFile(*substituted, "avatar.model3.json");
    writeAll(substitutedFd, "{}");
    close(substitutedFd);
    sealFile(*substituted, "avatar.model3.json", 2);
    setAfterCommitMarkerHook([] { throw std::runtime_error("injected before publication verification"); });
    expectFailure([&] { commit(*substituted); }, "injected before publication verification");
    setAfterCommitMarkerHook({});
    const fs::path substitutedPath = parent / "assets" / packageName("post-marker-substitution");
    const fs::path movedPath = parent / "assets" / (packageName("post-marker-substitution") + ".moved");
    fs::rename(substitutedPath, movedPath);
    fs::create_directory(substitutedPath);
    expectFailure([&] { verifyCommittedPublication(*substituted); }, "identity");
    fs::remove_all(substitutedPath);
    fs::rename(movedPath, substitutedPath);
    check(verifyCommittedPublication(*substituted),
          "restored committed publication did not verify");
    check(discard(*lease, packageName("post-marker-substitution"), "avatar.model3.json"),
          "verified substitution fixture could not be discarded");
    closeTransaction(*substituted);
    release(*lease);
}

void testMarkerReservationAndCollision(const fs::path& parent) {
    auto lease = acquire(parent.string(), "assets");
    auto transaction = createTransaction(*lease, packageName("markers"));
    expectFailure([&] { ensureDirectory(*transaction, ".live2d-package-committed-v1"); }, "reserved");
    expectFailure([&] {
        openNewFile(*transaction, "selected/.live2d-package-committed-v1");
    }, "reserved");
    expectFailure([&] {
        openNewFile(*transaction, "selected/.live2d-package-format-v1");
    }, "reserved");
    expectFailure([&] {
        openNewFile(*transaction, "selected/.live2d-cleanup-owned-v1");
    }, "reserved");
    expectFailure([&] {
        ensureDirectory(*transaction, ".live2d-package-owned-v1/intermediate");
    }, "reserved");
    expectFailure([&] {
        openNewFile(*transaction, ".live2d-package-committed-v1/intermediate.bin");
    }, "reserved");
    abort(*transaction);

    auto first = createTransaction(*lease, packageName("collision"));
    expectFailure([&] { createTransaction(*lease, packageName("collision")); }, "File exists");
    abort(*first);
    release(*lease);
}

void testRootLevelAndMarkerExclusion(const fs::path& parent) {
    auto lease = acquire(parent.string(), "assets");
    auto root = createTransaction(*lease, packageName("root"));
    const int fd = openNewFile(*root, "avatar.model3.JSON");
    writeAll(fd, "{}");
    close(fd);
    sealFile(*root, "avatar.model3.JSON", 2);
    const auto bytes = readFile(*root, "avatar.model3.JSON", 8);
    check(std::string(bytes.begin(), bytes.end()) == "{}", "root-level read mismatch");
    commit(*root);
    check(discard(*lease, packageName("root"), "avatar.model3.JSON"), "root-level discard failed");

    auto many = createTransaction(*lease, packageName("marker-exclusion"));
    for (int index = 0; index < 512; ++index) {
        const std::string name = "source-" + std::to_string(index);
        const int file = openNewFile(*many, name);
        close(file);
        sealFile(*many, name, 0);
    }
    commit(*many);

    auto entryLimit = createTransaction(*lease, packageName("entry-limit"));
    for (int index = 0; index < 512; ++index) {
        ensureDirectory(*entryLimit, "directory-" + std::to_string(index));
        const std::string name = "entry-" + std::to_string(index);
        const int file = openNewFile(*entryLimit, name);
        close(file);
        sealFile(*entryLimit, name, 0);
    }
    commit(*entryLimit);
    release(*lease);
}

void testMkdirSubstitutionHooks(const fs::path& parent) {
    const fs::path movedStorage = parent / "hook-storage.moved";
    setAfterMkdirHook([&](const std::string& name) {
        if (name == "hook-storage") {
            fs::rename(parent / "hook-storage", movedStorage);
            fs::create_directory(parent / "hook-storage");
        }
    });
    expectFailure([&] { acquire(parent.string(), "hook-storage"); }, "storage substituted after mkdir");
    setAfterMkdirHook({});
    fs::remove_all(parent / "hook-storage");
    fs::remove_all(movedStorage);

    auto lease = acquire(parent.string(), "assets");
    const fs::path package = parent / "assets" / packageName("hook-transaction");
    const fs::path movedPackage = parent / "assets" / (packageName("hook-transaction") + ".moved");
    setAfterMkdirHook([&](const std::string& name) {
        if (name == packageName("hook-transaction")) {
            fs::rename(package, movedPackage);
            fs::create_directory(package);
        }
    });
    expectFailure([&] { createTransaction(*lease, packageName("hook-transaction")); },
                  "transaction substituted after mkdir");
    setAfterMkdirHook({});
    check(fs::exists(movedPackage) && fs::exists(package),
          "transaction rollback touched a replacement directory");
    fs::remove_all(package);
    fs::remove_all(movedPackage);

    auto nested = createTransaction(*lease, packageName("hook-directory"));
    const fs::path nestedRoot = parent / "assets" / packageName("hook-directory");
    const fs::path movedDirectory = nestedRoot / "models.moved";
    setAfterMkdirHook([&](const std::string& name) {
        if (name == "models") {
            fs::rename(nestedRoot / "models", movedDirectory);
            fs::create_directory(nestedRoot / "models");
        }
    });
    expectFailure([&] { ensureDirectory(*nested, "models"); }, "transaction directory substituted after mkdir");
    setAfterMkdirHook({});
    closeTransaction(*nested);
    fs::remove_all(nestedRoot);
    release(*lease);
}

void testSubstitution(const fs::path& parent) {
    auto lease = acquire(parent.string(), "assets");
    auto transaction = createTransaction(*lease, packageName("substitution"));
    ensureDirectory(*transaction, "models");
    const fs::path package = parent / "assets" / packageName("substitution");
    fs::rename(package / "models", package / "models-moved");
    fs::create_directory(package / "models");
    expectFailure([&] { openNewFile(*transaction, "models/avatar.moc3"); }, "identity");
    fs::remove_all(package / "models-moved");
    fs::remove_all(package / "models");
    closeTransaction(*transaction);

    auto fileTransaction = createTransaction(*lease, packageName("file-substitution"));
    ensureDirectory(*fileTransaction, "models");
    const int fd = openNewFile(*fileTransaction, "models/avatar.moc3");
    writeAll(fd, "abc");
    close(fd);
    sealFile(*fileTransaction, "models/avatar.moc3", 3);
    fs::rename(parent / "assets" / packageName("file-substitution") / "models/avatar.moc3",
               parent / "assets" / packageName("file-substitution") / "models/avatar.moc3-old");
    std::ofstream replacement(parent / "assets" / packageName("file-substitution") / "models/avatar.moc3");
    replacement << "abc";
    replacement.close();
    expectFailure([&] { readFile(*fileTransaction, "models/avatar.moc3", 8); }, "changed");
    fs::remove_all(parent / "assets" / packageName("file-substitution") / "models");
    closeTransaction(*fileTransaction);

    auto sizeChanged = createTransaction(*lease, packageName("size-rewrite"));
    const int sizeFd = openNewFile(*sizeChanged, "avatar.moc3");
    writeAll(sizeFd, "abc");
    close(sizeFd);
    sealFile(*sizeChanged, "avatar.moc3", 3);
    {
        std::ofstream rewrite(parent / "assets" / packageName("size-rewrite") / "avatar.moc3",
                              std::ios::out | std::ios::trunc);
        rewrite << "abcdef";
    }
    expectFailure([&] { readFile(*sizeChanged, "avatar.moc3", 16); }, "changed after seal");
    closeTransaction(*sizeChanged);

    auto sameSize = createTransaction(*lease, packageName("same-size-rewrite"));
    const int sameFd = openNewFile(*sameSize, "avatar.moc3");
    writeAll(sameFd, "abc");
    close(sameFd);
    sealFile(*sameSize, "avatar.moc3", 3);
    {
        std::ofstream rewrite(parent / "assets" / packageName("same-size-rewrite") / "avatar.moc3",
                              std::ios::out | std::ios::trunc);
        rewrite << "xyz";
    }
    expectFailure([&] { commit(*sameSize); }, "changed");
    closeTransaction(*sameSize);
    release(*lease);
}

void testCrashRecoveryAndDiscard(const fs::path& parent) {
    auto initial = acquire(parent.string(), "assets");
    release(*initial);
    const pid_t child = fork();
    check(child >= 0, "fork failed");
    if (child == 0) {
        try {
            auto lease = acquire(parent.string(), "assets");
            auto crashed = createTransaction(*lease, packageName("crashed"));
            auto crashedWithCleanup = createTransaction(*lease, packageName("crashed-cleanup"));
            const fs::path cleanupPath = parent / "assets" / packageName("crashed-cleanup") /
                                         ".live2d-cleanup-owned-v1";
            const int cleanupFd = ::open(cleanupPath.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
            check(cleanupFd >= 0, "could not create simulated cleanup marker");
            writeAll(cleanupFd, "MobileLiveCaster Live2D cleanup owned 1\n");
            check(::fsync(cleanupFd) == 0, "could not sync simulated cleanup marker");
            close(cleanupFd);
            _exit(0);
        } catch (const std::exception& error) {
            std::cerr << "crash child: " << error.what() << "\n";
            _exit(2);
        }
    }
    int status = 0;
    check(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) == 0,
          "crash child failed");
    auto lease = acquire(parent.string(), "assets");
    scavenge(*lease);
    check(!fs::exists(parent / "assets" / packageName("crashed")), "uncommitted crash was retained");
    check(!fs::exists(parent / "assets" / packageName("crashed-cleanup")),
          "cleanup-marker crash was not recovered");
    committed(*lease, "discard");
    check(discard(*lease, packageName("discard"), "models/avatar.model3.json"), "discard failed");
    check(!discard(*lease, packageName("discard"), "models/avatar.model3.json"),
          "absent discard was not idempotent");
    check(storedPackageStats(*lease).committedCount == 4, "discarded package counted");
    release(*lease);
}

void testBoundedLock(const fs::path& parent) {
    int status = 0;
    const int lockFd = ::open(parent.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    check(lockFd >= 0 && ::flock(lockFd, LOCK_EX) == 0, "could not hold parent lock");
    int ready[2];
    check(pipe(ready) == 0, "pipe failed");
    const pid_t waiter = fork();
    check(waiter >= 0, "fork failed");
    if (waiter == 0) {
        close(ready[0]);
        close(lockFd);
        const char signal = 'r';
        write(ready[1], &signal, 1);
        close(ready[1]);
        try {
            auto lease = acquire(parent.string(), "assets", std::chrono::milliseconds(150));
            release(*lease);
            _exit(3);
        } catch (const std::exception& error) {
            _exit(std::string(error.what()).find("timeout") != std::string::npos ? 0 : 4);
        }
    }
    close(ready[1]);
    char signal = 0;
    check(read(ready[0], &signal, 1) == 1, "waiter did not start");
    close(ready[0]);
    const auto started = std::chrono::steady_clock::now();
    check(waitpid(waiter, &status, 0) == waiter && WIFEXITED(status) && WEXITSTATUS(status) == 0,
          "held lock did not time out");
    check(std::chrono::steady_clock::now() - started < std::chrono::seconds(2), "lock timeout was unbounded");
    flock(lockFd, LOCK_UN);
    close(lockFd);

    const int secondLock = ::open(parent.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    check(secondLock >= 0 && flock(secondLock, LOCK_EX) == 0, "could not hold serialization lock");
    int readyAgain[2];
    check(pipe(readyAgain) == 0, "pipe failed");
    const pid_t serializer = fork();
    check(serializer >= 0, "fork failed");
    if (serializer == 0) {
        close(readyAgain[0]);
        close(secondLock);
        const char signalAgain = 'r';
        write(readyAgain[1], &signalAgain, 1);
        close(readyAgain[1]);
        try {
            auto lease = acquire(parent.string(), "assets", std::chrono::seconds(2));
            release(*lease);
            _exit(0);
        } catch (...) {
            _exit(5);
        }
    }
    close(readyAgain[1]);
    check(read(readyAgain[0], &signal, 1) == 1, "serializer did not start");
    close(readyAgain[0]);
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    flock(secondLock, LOCK_UN);
    close(secondLock);
    check(waitpid(serializer, &status, 0) == serializer && WIFEXITED(status) && WEXITSTATUS(status) == 0,
          "waiter did not acquire after release");
}

void testPathReplacementFailClosed(const fs::path& parent) {
    auto lease = acquire(parent.string(), "assets");
    const fs::path moved = parent.string() + ".moved";
    fs::rename(parent, moved);
    fs::create_directory(parent);
    expectFailure([&] { scavenge(*lease); }, "parent path identity");
    fs::remove_all(parent);
    fs::rename(moved, parent);

    const fs::path storageMoved = parent / "assets.moved";
    fs::rename(parent / "assets", storageMoved);
    fs::create_directory(parent / "assets");
    expectFailure([&] { storedPackageStats(*lease); }, "storage entry identity");
    fs::remove_all(parent / "assets");
    fs::rename(storageMoved, parent / "assets");
    release(*lease);
}

int main() {
    char templatePath[] = "/tmp/live2d-package-store-XXXXXX";
    char* created = mkdtemp(templatePath);
    check(created != nullptr, "mkdtemp failed");
    const fs::path parent(created);
    try {
        testTransactionLedger(parent);
        testCommitPublicationFailure(parent);
        testMarkerReservationAndCollision(parent);
        testRootLevelAndMarkerExclusion(parent);
        testMkdirSubstitutionHooks(parent);
        testSubstitution(parent);
        testCrashRecoveryAndDiscard(parent);
        testBoundedLock(parent);
        testPathReplacementFailClosed(parent);
        fs::remove_all(parent);
        std::cout << "host POSIX Live2D package store tests passed\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << "\n";
        fs::remove_all(parent);
        return 1;
    }
}
`;

describe("Android Live2D POSIX package store", () => {
  it("passes the host descriptor, crash, collision, quarantine, and bounded-lock suite", () => {
    const fixture = mkdtempSync(join(tmpdir(), "live2d-package-store-test-"));
    const runner = join(fixture, "host-runner.cpp");
    const binary = join(fixture, "host-runner");
    const compiler = process.env.CXX || "c++";
    writeFileSync(runner, hostRunner);
    try {
      execFileSync(compiler, [
        "-std=c++17",
        "-Wall",
        "-Wextra",
        "-Werror=return-type",
        "-DLIVE2D_PACKAGE_STORE_TESTING",
        "-I",
        sourceRoot,
        runner,
        join(sourceRoot, "Live2DPackageStorePosix.cpp"),
        "-o",
        binary,
      ], { cwd: repoRoot, stdio: "pipe" });
      execFileSync(binary, [], { cwd: repoRoot, stdio: "pipe" });
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 20_000);
});
