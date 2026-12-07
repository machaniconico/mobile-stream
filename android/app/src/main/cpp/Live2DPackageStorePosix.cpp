#include "Live2DPackageStorePosix.hpp"

#include <algorithm>
#include <array>
#include <cerrno>
#include <cctype>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <map>
#include <mutex>
#include <functional>
#include <iomanip>
#include <random>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <chrono>
#include <utility>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>
#include <unordered_map>

namespace live2d::package_store {
namespace {

constexpr const char* kPackagePrefix = "live2d-package-";
constexpr const char* kCleanupPrefix = ".live2d-cleanup-";
constexpr const char* kOwnerMarker = ".live2d-package-owned-v1";
constexpr const char* kFormatMarker = ".live2d-package-format-v1";
constexpr const char* kCommitMarker = ".live2d-package-committed-v1";
constexpr const char* kCleanupMarker = ".live2d-cleanup-owned-v1";
constexpr const char* kOwnerContents = "MobileLiveCaster Live2D package owned 1\n";
constexpr const char* kFormatContents = "MobileLiveCaster Live2D package format 1\n";
constexpr const char* kCommitContents = "MobileLiveCaster Live2D package committed 1\n";
constexpr const char* kCleanupContents = "MobileLiveCaster Live2D cleanup owned 1\n";

constexpr std::size_t kMaximumDepth = 16;
constexpr std::size_t kMaximumEntries = 1024;
constexpr std::int64_t kMaximumFileBytes = 64LL * 1024 * 1024;
constexpr std::int64_t kMaximumPackageBytes = 256LL * 1024 * 1024;
constexpr std::int64_t kMaximumStoredPackages = 64;
constexpr std::int64_t kMaximumStoredBytes = 512LL * 1024 * 1024;

#ifdef LIVE2D_PACKAGE_STORE_TESTING
std::mutex testHookMutex;
AfterMkdirHook afterMkdirHook;
AfterCommitMarkerHook afterCommitMarkerHook;
AfterCommitMarkerInternalHook afterCommitMarkerInternalHook;
#endif

struct Identity {
    dev_t device = 0;
    ino_t inode = 0;
    mode_t type = 0;
};

struct FileSnapshot {
    Identity identity;
    off_t size = 0;
    time_t modificationSeconds = 0;
    long modificationNanoseconds = 0;
    time_t changeSeconds = 0;
    long changeNanoseconds = 0;
};

bool sameIdentity(const Identity& left, const Identity& right) {
    return left.device == right.device && left.inode == right.inode && left.type == right.type;
}

Identity identityFromStat(const struct stat& value) {
    return {static_cast<dev_t>(value.st_dev), static_cast<ino_t>(value.st_ino),
            static_cast<mode_t>(value.st_mode & S_IFMT)};
}

timespec modificationTime(const struct stat& value) {
#if defined(__APPLE__)
    return value.st_mtimespec;
#else
    return value.st_mtim;
#endif
}

timespec changeTime(const struct stat& value) {
#if defined(__APPLE__)
    return value.st_ctimespec;
#else
    return value.st_ctim;
#endif
}

FileSnapshot snapshotFromStat(const struct stat& value) {
    const timespec modification = modificationTime(value);
    const timespec change = changeTime(value);
    return {
        identityFromStat(value),
        static_cast<off_t>(value.st_size),
        modification.tv_sec,
        modification.tv_nsec,
        change.tv_sec,
        change.tv_nsec,
    };
}

bool sameSnapshot(const FileSnapshot& expected, const struct stat& value) {
    const FileSnapshot actual = snapshotFromStat(value);
    return sameIdentity(expected.identity, actual.identity) &&
        expected.size == actual.size &&
        expected.modificationSeconds == actual.modificationSeconds &&
        expected.modificationNanoseconds == actual.modificationNanoseconds &&
        expected.changeSeconds == actual.changeSeconds &&
        expected.changeNanoseconds == actual.changeNanoseconds;
}

bool isDirectory(const Identity& identity) { return identity.type == S_IFDIR; }
bool isRegular(const Identity& identity) { return identity.type == S_IFREG; }

[[noreturn]] void fail(const std::string& message) {
    throw std::runtime_error(message);
}

[[noreturn]] void failErrno(const std::string& operation) {
    std::ostringstream stream;
    stream << operation << ": " << std::strerror(errno);
    fail(stream.str());
}

void requireCondition(bool condition, const std::string& message) {
    if (!condition) fail(message);
}

bool entryExistsAt(int directoryFd, const std::string& name) {
    struct stat value {};
    if (::fstatat(directoryFd, name.c_str(), &value, AT_SYMLINK_NOFOLLOW) == 0) return true;
    if (errno == ENOENT) return false;
    failErrno("fstatat entry");
}

void closeFd(int fd) noexcept {
    if (fd >= 0) {
        while (::close(fd) != 0 && errno == EINTR) {
        }
    }
}

void writeAll(int fd, const void* data, std::size_t size) {
    const auto* bytes = static_cast<const std::uint8_t*>(data);
    while (size != 0) {
        const ssize_t written = ::write(fd, bytes, size);
        if (written < 0) {
            if (errno == EINTR) continue;
            failErrno("write");
        }
        if (written == 0) fail("write returned zero");
        bytes += written;
        size -= static_cast<std::size_t>(written);
    }
}

void syncFd(int fd, const std::string& operation) {
    while (::fsync(fd) != 0) {
        if (errno == EINTR) continue;
        failErrno(operation);
    }
}

Identity fstatIdentity(int fd, const std::string& operation) {
    struct stat value {};
    if (::fstat(fd, &value) != 0) failErrno(operation);
    return identityFromStat(value);
}

Identity fstatAt(int directoryFd, const std::string& name, bool noFollow = true) {
    struct stat value {};
    const int flags = noFollow ? AT_SYMLINK_NOFOLLOW : 0;
    if (::fstatat(directoryFd, name.c_str(), &value, flags) != 0) failErrno("fstatat");
    return identityFromStat(value);
}

#ifdef LIVE2D_PACKAGE_STORE_TESTING
void invokeAfterMkdirHook(const std::string& relativeName) {
    AfterMkdirHook hook;
    {
        std::lock_guard<std::mutex> lock(testHookMutex);
        hook = afterMkdirHook;
    }
    if (hook) hook(relativeName);
}

void invokeAfterCommitMarkerHook() {
    AfterCommitMarkerHook hook;
    {
        std::lock_guard<std::mutex> lock(testHookMutex);
        hook = afterCommitMarkerHook;
    }
    if (hook) hook();
}

void invokeAfterCommitMarkerInternalHook() {
    AfterCommitMarkerInternalHook hook;
    {
        std::lock_guard<std::mutex> lock(testHookMutex);
        hook = afterCommitMarkerInternalHook;
    }
    if (hook) hook();
}
#endif

Identity lstatPath(const std::string& path) {
    struct stat value {};
    if (::lstat(path.c_str(), &value) != 0) failErrno("lstat");
    return identityFromStat(value);
}

int openDirectoryAt(int parentFd, const std::string& name) {
    const int fd = ::openat(parentFd, name.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0) failErrno("openat directory");
    return fd;
}

std::vector<std::string> splitPath(const std::string& path);
void verifyEntry(int directoryFd, const std::string& name, const Identity& expected);

int openRelativeDirectory(int rootFd, const std::string& path) {
    if (path.empty()) {
        const int duplicate = ::dup(rootFd);
        if (duplicate < 0) failErrno("dup relative directory");
        return duplicate;
    }
    const auto components = splitPath(path);
    int current = ::dup(rootFd);
    if (current < 0) failErrno("dup relative directory");
    try {
        for (const auto& component : components) {
            const Identity expected = fstatAt(current, component);
            requireCondition(isDirectory(expected), "relative path component is not a directory");
            const int next = openDirectoryAt(current, component);
            requireCondition(sameIdentity(fstatIdentity(next, "fstat relative directory"), expected),
                             "relative directory component substituted");
            verifyEntry(current, component, expected);
            closeFd(current);
            current = next;
        }
        return current;
    } catch (...) {
        closeFd(current);
        throw;
    }
}

std::vector<std::string> splitPath(const std::string& path) {
    requireCondition(!path.empty(), "relative path is empty");
    requireCondition(path.front() != '/', "relative path is absolute");
    requireCondition(path.back() != '/', "relative path has an empty component");
    std::vector<std::string> components;
    std::size_t start = 0;
    while (start < path.size()) {
        const std::size_t end = path.find('/', start);
        const std::size_t length = end == std::string::npos ? path.size() - start : end - start;
        requireCondition(length != 0, "relative path has an empty component");
        const std::string component = path.substr(start, length);
        requireCondition(component != "." && component != "..", "relative path contains traversal");
        requireCondition(component.find('\0') == std::string::npos && component.find('\\') == std::string::npos,
                         "relative path contains an unsafe separator");
        components.push_back(component);
        if (end == std::string::npos) break;
        start = end + 1;
    }
    requireCondition(components.size() <= kMaximumDepth, "relative path is too deep");
    return components;
}

bool isHex(char value) {
    return std::isdigit(static_cast<unsigned char>(value)) ||
        (value >= 'a' && value <= 'f') || (value >= 'A' && value <= 'F');
}

bool isUuid(const std::string& value) {
    if (value.size() != 36) return false;
    for (std::size_t index = 0; index < value.size(); ++index) {
        const bool hyphen = index == 8 || index == 13 || index == 18 || index == 23;
        if (hyphen ? value[index] != '-' : !isHex(value[index])) return false;
    }
    return true;
}

bool isPackageName(const std::string& value) {
    const std::string prefix(kPackagePrefix);
    if (value.rfind(prefix, 0) != 0 || value.size() <= prefix.size() + 1 + 36) return false;
    const std::size_t separator = value.size() - 37;
    if (value[separator] != '-' || !isUuid(value.substr(separator + 1))) return false;
    const std::string safe = value.substr(prefix.size(), separator - prefix.size());
    if (safe.empty() || safe.size() > 48) return false;
    return std::all_of(safe.begin(), safe.end(), [](char value) {
        return std::isalnum(static_cast<unsigned char>(value)) || value == '_' || value == '-';
    });
}

bool isCleanupName(const std::string& value) {
    const std::string prefix(kCleanupPrefix);
    return value.rfind(prefix, 0) == 0 && isUuid(value.substr(prefix.size()));
}

bool isReservedMarkerName(const std::string& value) {
    return value == kOwnerMarker || value == kFormatMarker || value == kCommitMarker ||
        value == kCleanupMarker;
}

bool endsWithModel3Json(const std::string& value) {
    constexpr const char* suffix = ".model3.json";
    constexpr std::size_t length = 12;
    if (value.size() < length) return false;
    const std::size_t start = value.size() - length;
    for (std::size_t index = 0; index < length; ++index) {
        if (std::tolower(static_cast<unsigned char>(value[start + index])) != suffix[index]) return false;
    }
    return true;
}

void requireLeafName(const std::string& name) {
    requireCondition(!name.empty() && name != "." && name != "..", "invalid directory entry name");
    requireCondition(name.find('/') == std::string::npos && name.find('\\') == std::string::npos &&
                     name.find('\0') == std::string::npos,
                     "invalid directory entry name");
}

std::string joinPath(const std::string& parent, const std::string& child) {
    return parent + (parent.empty() || parent.back() == '/' ? "" : "/") + child;
}

std::vector<std::string> directoryEntries(int directoryFd) {
    const int duplicate = ::dup(directoryFd);
    if (duplicate < 0) failErrno("dup directory");
    DIR* directory = ::fdopendir(duplicate);
    if (directory == nullptr) {
        closeFd(duplicate);
        failErrno("fdopendir");
    }
    try {
        ::rewinddir(directory);
        std::vector<std::string> result;
        while (true) {
            errno = 0;
            dirent* entry = ::readdir(directory);
            if (entry == nullptr) {
                if (errno != 0) failErrno("readdir");
                break;
            }
            const std::string name(entry->d_name);
            if (name == "." || name == "..") continue;
            requireLeafName(name);
            result.push_back(name);
            requireCondition(result.size() <= kMaximumEntries + 64, "directory contains too many entries");
        }
        ::closedir(directory);
        directory = nullptr;
        std::sort(result.begin(), result.end());
        return result;
    } catch (...) {
        if (directory != nullptr) ::closedir(directory);
        throw;
    }
}

void verifyEntry(int directoryFd, const std::string& name, const Identity& expected) {
    const Identity current = fstatAt(directoryFd, name);
    requireCondition(sameIdentity(current, expected), "directory entry identity changed");
}

void readExact(int fd, std::vector<std::uint8_t>& output, std::size_t maximum) {
    output.clear();
    std::uint8_t buffer[16 * 1024];
    while (true) {
        const ssize_t count = ::read(fd, buffer, sizeof(buffer));
        if (count < 0) {
            if (errno == EINTR) continue;
            failErrno("read");
        }
        if (count == 0) break;
        requireCondition(static_cast<std::size_t>(count) <= maximum - output.size(), "file exceeds limit");
        output.insert(output.end(), buffer, buffer + count);
    }
}

std::string randomUuid() {
    std::array<unsigned char, 16> bytes{};
    std::random_device random;
    for (auto& byte : bytes) byte = static_cast<unsigned char>(random());
    bytes[6] = static_cast<unsigned char>((bytes[6] & 0x0f) | 0x40);
    bytes[8] = static_cast<unsigned char>((bytes[8] & 0x3f) | 0x80);
    std::ostringstream stream;
    stream << std::hex << std::setfill('0');
    for (std::size_t index = 0; index < bytes.size(); ++index) {
        if (index == 4 || index == 6 || index == 8 || index == 10) stream << '-';
        stream << std::setw(2) << static_cast<unsigned int>(bytes[index]);
    }
    return stream.str();
}

std::vector<std::uint8_t> readNamedFile(int directoryFd, const std::string& name, std::size_t maximum) {
    int fd = ::openat(directoryFd, name.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0) failErrno("openat file");
    try {
        const Identity identity = fstatIdentity(fd, "fstat file");
        requireCondition(isRegular(identity), "marker is not a regular file");
        std::vector<std::uint8_t> output;
        readExact(fd, output, maximum);
        verifyEntry(directoryFd, name, identity);
        closeFd(fd);
        fd = -1;
        return output;
    } catch (...) {
        closeFd(fd);
        throw;
    }
}

bool markerMatches(int directoryFd, const char* name, const char* contents) {
    try {
        const auto bytes = readNamedFile(directoryFd, name, std::strlen(contents));
        return bytes.size() == std::strlen(contents) &&
            std::memcmp(bytes.data(), contents, bytes.size()) == 0;
    } catch (const std::exception&) {
        return false;
    }
}

Identity readMarkerIdentity(int directoryFd, const char* name, const char* contents) {
    int fd = ::openat(directoryFd, name, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0) failErrno("open marker");
    try {
        const Identity identity = fstatIdentity(fd, "fstat marker");
        requireCondition(isRegular(identity), "marker is not regular");
        std::vector<std::uint8_t> bytes;
        readExact(fd, bytes, std::strlen(contents));
        requireCondition(bytes.size() == std::strlen(contents) &&
                         std::memcmp(bytes.data(), contents, bytes.size()) == 0,
                         "marker contents are invalid");
        closeFd(fd);
        fd = -1;
        verifyEntry(directoryFd, name, identity);
        return identity;
    } catch (...) {
        closeFd(fd);
        throw;
    }
}

Identity createMarker(int directoryFd, const char* name, const char* contents) {
    const int fd = ::openat(directoryFd, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) failErrno("create marker");
    try {
        const Identity identity = fstatIdentity(fd, "fstat marker");
        requireCondition(isRegular(identity), "marker is not regular");
        writeAll(fd, contents, std::strlen(contents));
        syncFd(fd, "fsync marker");
#ifdef LIVE2D_PACKAGE_STORE_TESTING
        if (std::strcmp(name, kCommitMarker) == 0) invokeAfterCommitMarkerInternalHook();
#endif
        verifyEntry(directoryFd, name, identity);
        closeFd(fd);
        return identity;
    } catch (...) {
        closeFd(fd);
        throw;
    }
}

}  // namespace

struct Lease : public std::enable_shared_from_this<Lease> {
    std::string parentPath;
    std::string storageName;
    std::string storagePath;
    int parentFd = -1;
    int storageFd = -1;
    Identity parentIdentity;
    Identity storageIdentity;
    bool active = true;
    std::mutex mutex;

    ~Lease() { release(*this); }
};

struct Transaction {
    std::shared_ptr<Lease> lease;
    std::string directoryName;
    int directoryFd = -1;
    Identity directoryIdentity;
    std::map<std::string, Identity> directories;
    std::map<std::string, Identity> files;
    std::map<std::string, FileSnapshot> snapshots;
    std::map<std::string, bool> sealed;
    bool active = true;
    bool committed = false;
    std::mutex mutex;

    ~Transaction() {
        if (active && lease != nullptr && lease->active) {
            try {
                abort(*this);
            } catch (...) {
            }
        }
        closeFd(directoryFd);
    }
};

namespace {

void requireLeaseActive(Lease& lease) {
    std::lock_guard<std::mutex> lock(lease.mutex);
    requireCondition(lease.active && lease.parentFd >= 0 && lease.storageFd >= 0, "storage lease is inactive");
    const Identity parentFdIdentity = fstatIdentity(lease.parentFd, "fstat parent");
    requireCondition(sameIdentity(parentFdIdentity, lease.parentIdentity), "parent descriptor identity changed");
    const Identity parentPathIdentity = lstatPath(lease.parentPath);
    requireCondition(sameIdentity(parentPathIdentity, lease.parentIdentity), "parent path identity changed");
    const Identity storageFdIdentity = fstatIdentity(lease.storageFd, "fstat storage");
    requireCondition(sameIdentity(storageFdIdentity, lease.storageIdentity), "storage descriptor identity changed");
    const Identity storageEntryIdentity = fstatAt(lease.parentFd, lease.storageName);
    requireCondition(sameIdentity(storageEntryIdentity, lease.storageIdentity), "storage entry identity changed");
    const Identity storagePathIdentity = lstatPath(lease.storagePath);
    requireCondition(sameIdentity(storagePathIdentity, lease.storageIdentity), "storage path identity changed");
}

void requireTransactionActive(Transaction& transaction) {
    requireCondition(transaction.active && !transaction.committed, "transaction is inactive");
    requireLeaseActive(*transaction.lease);
    verifyEntry(transaction.lease->storageFd, transaction.directoryName, transaction.directoryIdentity);
    const Identity current = fstatIdentity(transaction.directoryFd, "fstat transaction");
    requireCondition(sameIdentity(current, transaction.directoryIdentity), "transaction identity changed");
    requireCondition(markerMatches(transaction.directoryFd, kOwnerMarker, kOwnerContents),
                     "transaction ownership marker is invalid");
}

int openTrackedDirectory(Transaction& transaction, const std::string& path, bool allowRoot) {
    if (path.empty()) {
        requireCondition(allowRoot, "directory path is empty");
        const int root = ::dup(transaction.directoryFd);
        if (root < 0) failErrno("dup transaction");
        return root;
    }
    const auto components = splitPath(path);
    if (!allowRoot) requireCondition(!components.empty(), "directory path is empty");
    int current = ::dup(transaction.directoryFd);
    if (current < 0) failErrno("dup transaction");
    std::string prefix;
    try {
        for (const auto& component : components) {
            prefix = prefix.empty() ? component : prefix + "/" + component;
            int next = -1;
            try {
                next = openDirectoryAt(current, component);
                const Identity identity = fstatIdentity(next, "fstat transaction directory");
                const auto tracked = transaction.directories.find(prefix);
                requireCondition(tracked != transaction.directories.end(), "unexpected transaction directory");
                requireCondition(sameIdentity(identity, tracked->second), "transaction directory identity changed");
                closeFd(current);
                current = next;
                next = -1;
            } catch (...) {
                closeFd(next);
                throw;
            }
        }
    } catch (...) {
        closeFd(current);
        throw;
    }
    return current;
}

int ensureTrackedDirectory(Transaction& transaction, const std::string& path) {
    requireTransactionActive(transaction);
    if (path.empty()) {
        const int root = ::dup(transaction.directoryFd);
        if (root < 0) failErrno("dup transaction");
        return root;
    }
    const auto components = splitPath(path);
    int current = ::dup(transaction.directoryFd);
    if (current < 0) failErrno("dup transaction");
    std::string prefix;
    try {
        for (const auto& component : components) {
            prefix = prefix.empty() ? component : prefix + "/" + component;
            const auto tracked = transaction.directories.find(prefix);
            if (tracked != transaction.directories.end()) {
                int next = -1;
                try {
                    next = openDirectoryAt(current, component);
                    const Identity identity = fstatIdentity(next, "fstat transaction directory");
                    requireCondition(sameIdentity(identity, tracked->second), "transaction directory identity changed");
                    verifyEntry(current, component, tracked->second);
                    closeFd(current);
                    current = next;
                    next = -1;
                } catch (...) {
                    closeFd(next);
                    throw;
                }
                continue;
            }
            if (::mkdirat(current, component.c_str(), 0700) != 0) failErrno("mkdirat transaction directory");
            const Identity createdIdentity = fstatAt(current, component);
            requireCondition(isDirectory(createdIdentity), "new transaction entry is not a directory");
#ifdef LIVE2D_PACKAGE_STORE_TESTING
            invokeAfterMkdirHook(prefix);
#endif
            int next = -1;
            try {
                next = openDirectoryAt(current, component);
                const Identity identity = fstatIdentity(next, "fstat new transaction directory");
                requireCondition(sameIdentity(identity, createdIdentity), "transaction directory substituted after mkdir");
                verifyEntry(current, component, createdIdentity);
                transaction.directories.emplace(prefix, createdIdentity);
                closeFd(current);
                current = next;
                next = -1;
            } catch (...) {
                closeFd(next);
                throw;
            }
        }
        return current;
    } catch (...) {
        closeFd(current);
        throw;
    }
}

int openTrackedFile(Transaction& transaction, const std::string& path, int flags) {
    const auto components = splitPath(path);
    const std::string parent = path.find_last_of('/') == std::string::npos
        ? ""
        : path.substr(0, path.find_last_of('/'));
    const std::string leaf = components.back();
    int parentFd = openTrackedDirectory(transaction, parent, true);
    const int fd = ::openat(parentFd, leaf.c_str(), flags | O_NOFOLLOW | O_CLOEXEC);
    const int saved = errno;
    closeFd(parentFd);
    errno = saved;
    if (fd < 0) failErrno("openat transaction file");
    return fd;
}

void verifyTransactionLayout(Transaction& transaction) {
    std::map<std::string, bool> seenDirectories;
    std::map<std::string, bool> seenFiles;
    std::int64_t userBytes = 0;
    std::size_t userEntryCount = 0;
    std::size_t userFileCount = 0;

    std::function<void(int, const std::string&, std::size_t)> visit =
        [&](int directoryFd, const std::string& prefix, std::size_t depth) {
            requireCondition(depth <= kMaximumDepth, "transaction is too deep");
            const auto names = directoryEntries(directoryFd);
            for (const auto& name : names) {
                const std::string path = prefix.empty() ? name : prefix + "/" + name;
                const Identity identity = fstatAt(directoryFd, name);
                const bool internalMarker = prefix.empty() && isReservedMarkerName(name);
                if (!internalMarker) {
                    ++userEntryCount;
                    requireCondition(userEntryCount <= kMaximumEntries, "transaction has too many entries");
                }
                if (isDirectory(identity)) {
                    requireCondition(!internalMarker, "transaction marker is not a regular file");
                    const auto tracked = transaction.directories.find(path);
                    requireCondition(tracked != transaction.directories.end(), "unexpected transaction directory");
                    requireCondition(sameIdentity(identity, tracked->second), "transaction directory substituted");
                    const int child = openDirectoryAt(directoryFd, name);
                    seenDirectories[path] = true;
                    try {
                        visit(child, path, depth + 1);
                        requireCondition(sameIdentity(fstatIdentity(child, "fstat transaction directory after visit"), identity),
                                         "transaction directory changed during layout verification");
                        verifyEntry(directoryFd, name, identity);
                    } catch (...) {
                        closeFd(child);
                        throw;
                    }
                    closeFd(child);
                } else {
                    requireCondition(isRegular(identity), "transaction contains unsupported entry");
                    const auto tracked = transaction.files.find(path);
                    requireCondition(tracked != transaction.files.end(), "unexpected transaction file");
                    requireCondition(sameIdentity(identity, tracked->second), "transaction file substituted");
                    requireCondition(path == kOwnerMarker || path == kFormatMarker || path == kCommitMarker ||
                                     (transaction.sealed[path] && path != kCleanupMarker),
                                     "transaction contains an unsealed file");
                    struct stat value {};
                    if (::fstatat(directoryFd, name.c_str(), &value, AT_SYMLINK_NOFOLLOW) != 0) {
                        failErrno("fstatat transaction file");
                    }
                    requireCondition(value.st_size <= kMaximumFileBytes, "transaction file is too large");
                    if (!internalMarker) {
                        const auto snapshot = transaction.snapshots.find(path);
                        requireCondition(snapshot != transaction.snapshots.end() &&
                                         sameSnapshot(snapshot->second, value),
                                         "sealed transaction file changed");
                    }
                    if (!internalMarker) {
                        ++userFileCount;
                        requireCondition(userFileCount <= 512, "transaction contains too many files");
                        requireCondition(userBytes <= kMaximumPackageBytes - value.st_size,
                                         "transaction exceeds package size limit");
                        userBytes += value.st_size;
                    }
                    seenFiles[path] = true;
                }
            }
        };

    visit(transaction.directoryFd, "", 0);
    for (const auto& entry : transaction.directories) {
        if (seenDirectories.count(entry.first) == 0) {
            std::ostringstream message;
            message << "tracked directory is missing: " << entry.first << " (seen:";
            for (const auto& seen : seenDirectories) message << " " << seen.first;
            message << ")";
            fail(message.str());
        }
    }
    for (const auto& entry : transaction.files) {
        requireCondition(seenFiles.count(entry.first) != 0, "tracked file is missing");
    }
}

void syncTransactionTree(Transaction& transaction, int directoryFd, const std::string& prefix, std::size_t depth) {
    requireCondition(depth <= kMaximumDepth, "transaction is too deep");
    for (const auto& name : directoryEntries(directoryFd)) {
        const std::string path = prefix.empty() ? name : prefix + "/" + name;
        const Identity expected = fstatAt(directoryFd, name);
        const bool internalMarker = prefix.empty() && isReservedMarkerName(name);
        if (isDirectory(expected)) {
            const auto tracked = transaction.directories.find(path);
            requireCondition(tracked != transaction.directories.end() && sameIdentity(tracked->second, expected),
                             "transaction directory substituted");
            const int child = openDirectoryAt(directoryFd, name);
            try {
                requireCondition(sameIdentity(fstatIdentity(child, "fstat transaction directory"), expected),
                                 "transaction directory substituted");
                syncTransactionTree(transaction, child, path, depth + 1);
                syncFd(child, "fsync transaction directory");
                requireCondition(sameIdentity(fstatIdentity(child, "fstat transaction directory after sync"), expected),
                                 "transaction directory changed during sync");
                verifyEntry(directoryFd, name, expected);
            } catch (...) {
                closeFd(child);
                throw;
            }
            closeFd(child);
        } else {
            requireCondition(isRegular(expected), "transaction contains unsupported entry");
            const auto tracked = transaction.files.find(path);
            requireCondition(tracked != transaction.files.end() && sameIdentity(tracked->second, expected),
                             "transaction file substituted");
            requireCondition(path == kOwnerMarker || path == kFormatMarker || path == kCommitMarker ||
                             transaction.sealed[path], "transaction contains an unsealed file");
            const int fd = ::openat(directoryFd, name.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
            if (fd < 0) failErrno("openat transaction file for sync");
            try {
                struct stat before {};
                if (::fstat(fd, &before) != 0) failErrno("fstat transaction file for sync");
                requireCondition(sameIdentity(identityFromStat(before), expected),
                                 "transaction file substituted");
                if (!internalMarker) {
                    const auto snapshot = transaction.snapshots.find(path);
                    requireCondition(snapshot != transaction.snapshots.end() &&
                                     sameSnapshot(snapshot->second, before),
                                     "sealed transaction file changed during sync");
                }
                syncFd(fd, "fsync transaction file");
                struct stat after {};
                if (::fstat(fd, &after) != 0) failErrno("fstat transaction file after sync");
                requireCondition(sameIdentity(identityFromStat(after), expected),
                                 "transaction file changed during sync");
                if (!internalMarker) {
                    const auto snapshot = transaction.snapshots.find(path);
                    requireCondition(snapshot != transaction.snapshots.end() &&
                                     sameSnapshot(snapshot->second, after),
                                     "sealed transaction file changed after sync");
                }
                verifyEntry(directoryFd, name, expected);
            } catch (...) {
                closeFd(fd);
                throw;
            }
            closeFd(fd);
        }
    }
}

void removeDirectoryContents(int directoryFd, const char* preserveName, std::size_t depth, std::size_t& count) {
    requireCondition(depth <= kMaximumDepth + 2, "cleanup is too deep");
    for (const auto& name : directoryEntries(directoryFd)) {
        if (preserveName != nullptr && name == preserveName) continue;
        ++count;
        requireCondition(count <= kMaximumEntries + 64, "cleanup contains too many entries");
        const Identity identity = fstatAt(directoryFd, name);
        if (isDirectory(identity)) {
            const int child = openDirectoryAt(directoryFd, name);
            try {
                requireCondition(sameIdentity(fstatIdentity(child, "fstat cleanup directory"), identity),
                                 "cleanup directory identity changed");
                removeDirectoryContents(child, nullptr, depth + 1, count);
                verifyEntry(directoryFd, name, identity);
                if (::unlinkat(directoryFd, name.c_str(), AT_REMOVEDIR) != 0) failErrno("unlinkat cleanup directory");
            } catch (...) {
                closeFd(child);
                throw;
            }
            closeFd(child);
        } else {
            requireCondition(isRegular(identity), "cleanup contains unsupported entry");
            verifyEntry(directoryFd, name, identity);
            if (::unlinkat(directoryFd, name.c_str(), 0) != 0) failErrno("unlinkat cleanup file");
        }
    }
    syncFd(directoryFd, "fsync cleanup directory");
}

void removeOwnedDirectory(Lease& lease, const std::string& name, const Identity& expected, bool alreadyQuarantined) {
    requireLeaseActive(lease);
    int directoryFd = openDirectoryAt(lease.storageFd, name);
    try {
        requireCondition(sameIdentity(fstatIdentity(directoryFd, "fstat owned directory"), expected),
                         "owned directory identity changed");
        requireCondition(markerMatches(directoryFd, kOwnerMarker, kOwnerContents) ||
                         markerMatches(directoryFd, kCleanupMarker, kCleanupContents),
                         "owned directory marker is invalid");
        std::string cleanupName = name;
        if (!alreadyQuarantined) {
            Identity cleanupIdentity;
            if (entryExistsAt(directoryFd, kCleanupMarker)) {
                cleanupIdentity = readMarkerIdentity(directoryFd, kCleanupMarker, kCleanupContents);
            } else {
                cleanupIdentity = createMarker(directoryFd, kCleanupMarker, kCleanupContents);
            }
            verifyEntry(directoryFd, kCleanupMarker, cleanupIdentity);
            syncFd(directoryFd, "fsync cleanup ownership");
            verifyEntry(lease.storageFd, name, expected);
            cleanupName = std::string(kCleanupPrefix) + randomUuid();
            for (unsigned int attempt = 0; entryExistsAt(lease.storageFd, cleanupName); ++attempt) {
                requireCondition(attempt < 1000, "cleanup quarantine name collision limit exceeded");
                cleanupName = std::string(kCleanupPrefix) + randomUuid();
            }
            if (::renameat(lease.storageFd, name.c_str(), lease.storageFd, cleanupName.c_str()) != 0) {
                failErrno("renameat cleanup quarantine");
            }
            requireCondition(!entryExistsAt(lease.storageFd, name),
                             "owned directory quarantine did not detach original");
            verifyEntry(lease.storageFd, cleanupName, expected);
        }
        std::size_t removed = 0;
        removeDirectoryContents(directoryFd, kCleanupMarker, 0, removed);
        requireCondition(markerMatches(directoryFd, kCleanupMarker, kCleanupContents),
                         "cleanup ownership marker changed");
        if (::unlinkat(directoryFd, kCleanupMarker, 0) != 0) failErrno("unlinkat cleanup ownership marker");
        syncFd(directoryFd, "fsync cleaned directory");
        closeFd(directoryFd);
        directoryFd = -1;
        if (::unlinkat(lease.storageFd, cleanupName.c_str(), AT_REMOVEDIR) != 0) failErrno("unlinkat cleanup quarantine");
        syncFd(lease.storageFd, "fsync storage after cleanup");
    } catch (...) {
        closeFd(directoryFd);
        throw;
    }
}

bool isEmptyDirectory(int directoryFd) {
    return directoryEntries(directoryFd).empty();
}

void scavengeInternal(Lease& lease) {
    requireLeaseActive(lease);
    for (const auto& name : directoryEntries(lease.storageFd)) {
        const bool package = name.rfind(kPackagePrefix, 0) == 0;
        const bool cleanup = name.rfind(kCleanupPrefix, 0) == 0;
        if (!package && !cleanup) continue;
        const Identity identity = fstatAt(lease.storageFd, name);
        requireCondition(isDirectory(identity), "suspicious package-store prefix entry");
        int directoryFd = openDirectoryAt(lease.storageFd, name);
        try {
            requireCondition(sameIdentity(fstatIdentity(directoryFd, "fstat scavenged directory"), identity),
                             "scavenged directory identity changed");
            const bool empty = isEmptyDirectory(directoryFd);
            if (cleanup) {
                requireCondition(isCleanupName(name), "suspicious cleanup name");
                const bool owned = markerMatches(directoryFd, kCleanupMarker, kCleanupContents);
                closeFd(directoryFd);
                directoryFd = -1;
                requireCondition(owned, "unowned cleanup quarantine");
                removeOwnedDirectory(lease, name, identity, true);
                continue;
            }
            requireCondition(isPackageName(name), "suspicious package name");
            const bool owner = markerMatches(directoryFd, kOwnerMarker, kOwnerContents);
            const bool format = markerMatches(directoryFd, kFormatMarker, kFormatContents);
            const bool commitMarker = markerMatches(directoryFd, kCommitMarker, kCommitContents);
            const bool ownerPresent = entryExistsAt(directoryFd, kOwnerMarker);
            const bool formatPresent = entryExistsAt(directoryFd, kFormatMarker);
            const bool commitPresent = entryExistsAt(directoryFd, kCommitMarker);
            const bool cleanupPresent = entryExistsAt(directoryFd, kCleanupMarker);
            const bool cleanupMarker = markerMatches(directoryFd, kCleanupMarker, kCleanupContents);
            requireCondition(!ownerPresent || owner, "suspicious package ownership marker");
            requireCondition(!formatPresent || format, "suspicious package format marker");
            requireCondition(!commitPresent || commitMarker, "suspicious package commit marker");
            requireCondition(!cleanupPresent || cleanupMarker,
                             "suspicious package cleanup marker");
            requireCondition(!(owner && format && commitMarker && cleanupPresent),
                             "committed package has cleanup ownership");
            if (owner && format && commitMarker) {
                verifyEntry(lease.storageFd, name, identity);
                requireCondition(sameIdentity(fstatAt(lease.storageFd, name), identity),
                                 "committed package identity changed");
                closeFd(directoryFd);
                directoryFd = -1;
                continue;
            }
            if (!owner && !format && !commitMarker && empty) {
                verifyEntry(lease.storageFd, name, identity);
                closeFd(directoryFd);
                directoryFd = -1;
                if (::unlinkat(lease.storageFd, name.c_str(), AT_REMOVEDIR) != 0) failErrno("unlinkat empty transaction");
                syncFd(lease.storageFd, "fsync storage after empty recovery");
                continue;
            }
            requireCondition(owner && !commitMarker, "suspicious uncommitted package");
            closeFd(directoryFd);
            directoryFd = -1;
            removeOwnedDirectory(lease, name, identity, false);
        } catch (...) {
            closeFd(directoryFd);
            throw;
        }
    }
    syncFd(lease.storageFd, "fsync storage after scavenge");
}

struct ScanResult {
    std::int64_t userBytes = 0;
    std::int64_t storedBytes = 0;
    std::size_t userEntries = 0;
    std::size_t userFiles = 0;
};

void scanCommittedDirectory(int directoryFd, std::size_t depth, ScanResult& result) {
    requireCondition(depth <= kMaximumDepth, "stored package is too deep");
    for (const auto& name : directoryEntries(directoryFd)) {
        const Identity identity = fstatAt(directoryFd, name);
        const bool internalMarker = depth == 0 && isReservedMarkerName(name);
        if (!internalMarker) {
            ++result.userEntries;
            requireCondition(result.userEntries <= kMaximumEntries, "stored package has too many entries");
        }
        if (isDirectory(identity)) {
            requireCondition(!internalMarker, "stored marker is not a regular file");
            const int child = openDirectoryAt(directoryFd, name);
            try {
                requireCondition(sameIdentity(fstatIdentity(child, "fstat stored directory"), identity),
                                 "stored package directory substituted");
                scanCommittedDirectory(child, depth + 1, result);
                verifyEntry(directoryFd, name, identity);
            } catch (...) {
                closeFd(child);
                throw;
            }
            closeFd(child);
        } else {
            requireCondition(isRegular(identity), "stored package contains unsafe entry");
            const int fd = ::openat(directoryFd, name.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
            if (fd < 0) failErrno("openat stored file");
            struct stat before {};
            struct stat after {};
            try {
                if (::fstat(fd, &before) != 0) failErrno("fstat stored file");
                requireCondition(sameIdentity(identityFromStat(before), identity),
                                 "stored package file substituted");
                requireCondition(before.st_size <= kMaximumFileBytes, "stored package file is too large");
                if (!internalMarker) {
                    requireCondition(result.userBytes <= kMaximumPackageBytes - before.st_size,
                                     "stored package exceeds package size limit");
                    ++result.userFiles;
                    requireCondition(result.userFiles <= 512, "stored package contains too many files");
                }
                if (::fstat(fd, &after) != 0) failErrno("fstat stored file after scan");
                requireCondition(sameIdentity(identityFromStat(after), identity) &&
                                 after.st_size == before.st_size,
                                 "stored package file changed during scan");
                verifyEntry(directoryFd, name, identity);
                result.storedBytes += before.st_size;
                if (!internalMarker) result.userBytes += before.st_size;
            } catch (...) {
                closeFd(fd);
                throw;
            }
            closeFd(fd);
        }
    }
}

}  // namespace

#ifdef LIVE2D_PACKAGE_STORE_TESTING
void setAfterMkdirHook(AfterMkdirHook hook) {
    std::lock_guard<std::mutex> lock(testHookMutex);
    afterMkdirHook = std::move(hook);
}

void setAfterCommitMarkerHook(AfterCommitMarkerHook hook) {
    std::lock_guard<std::mutex> lock(testHookMutex);
    afterCommitMarkerHook = std::move(hook);
}

void setAfterCommitMarkerInternalHook(AfterCommitMarkerInternalHook hook) {
    std::lock_guard<std::mutex> lock(testHookMutex);
    afterCommitMarkerInternalHook = std::move(hook);
}
#endif

std::shared_ptr<Lease> acquire(
    const std::string& parentPath,
    const std::string& storageName,
    std::chrono::milliseconds lockTimeout
) {
    requireCondition(!parentPath.empty(), "parent path is empty");
    requireLeafName(storageName);
    const int parentFd = ::open(parentPath.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (parentFd < 0) failErrno("open parent");
    int storageFd = -1;
    try {
        const Identity parentIdentity = fstatIdentity(parentFd, "fstat parent");
        requireCondition(isDirectory(parentIdentity), "parent is not a directory");
        const auto deadline = std::chrono::steady_clock::now() + lockTimeout;
        while (true) {
            if (::flock(parentFd, LOCK_EX | LOCK_NB) == 0) break;
            if (errno == EINTR) continue;
            if (errno != EWOULDBLOCK && errno != EAGAIN) failErrno("flock parent");
            if (std::chrono::steady_clock::now() >= deadline) fail("storage lock timeout");
            std::this_thread::sleep_for(std::chrono::milliseconds(5));
        }
        requireCondition(sameIdentity(lstatPath(parentPath), parentIdentity), "parent path changed");

        bool created = false;
        if (::mkdirat(parentFd, storageName.c_str(), 0700) == 0) {
            created = true;
        } else if (errno != EEXIST) {
            failErrno("mkdirat storage");
        }
        const Identity createdStorageIdentity = fstatAt(parentFd, storageName);
        requireCondition(isDirectory(createdStorageIdentity), "new storage entry is not a directory");
#ifdef LIVE2D_PACKAGE_STORE_TESTING
        if (created) invokeAfterMkdirHook(storageName);
#endif
        storageFd = openDirectoryAt(parentFd, storageName);
        const Identity storageIdentity = fstatIdentity(storageFd, "fstat storage");
        requireCondition(isDirectory(storageIdentity), "storage is not a directory");
        requireCondition(sameIdentity(storageIdentity, createdStorageIdentity), "storage substituted after mkdir");
        verifyEntry(parentFd, storageName, storageIdentity);
        if (created) syncFd(parentFd, "fsync parent after storage creation");
        auto lease = std::make_shared<Lease>();
        lease->parentPath = parentPath;
        lease->storageName = storageName;
        lease->storagePath = joinPath(parentPath, storageName);
        lease->parentFd = parentFd;
        lease->storageFd = storageFd;
        lease->parentIdentity = parentIdentity;
        lease->storageIdentity = storageIdentity;
        requireCondition(sameIdentity(lstatPath(lease->storagePath), storageIdentity), "storage path changed");
        storageFd = -1;
        return lease;
    } catch (...) {
        closeFd(storageFd);
        ::flock(parentFd, LOCK_UN);
        closeFd(parentFd);
        throw;
    }
}

void release(Lease& lease) noexcept {
    std::lock_guard<std::mutex> lock(lease.mutex);
    if (!lease.active) return;
    lease.active = false;
    if (lease.parentFd >= 0) ::flock(lease.parentFd, LOCK_UN);
    closeFd(lease.storageFd);
    closeFd(lease.parentFd);
    lease.storageFd = -1;
    lease.parentFd = -1;
}

void scavenge(Lease& lease) { scavengeInternal(lease); }

std::shared_ptr<Transaction> createTransaction(Lease& lease, const std::string& directoryName) {
    requireLeaseActive(lease);
    requireCondition(isPackageName(directoryName), "invalid transaction directory name");
    if (::mkdirat(lease.storageFd, directoryName.c_str(), 0700) != 0) failErrno("mkdirat transaction");
    const Identity createdIdentity = fstatAt(lease.storageFd, directoryName);
    requireCondition(isDirectory(createdIdentity), "new transaction entry is not a directory");
#ifdef LIVE2D_PACKAGE_STORE_TESTING
    invokeAfterMkdirHook(directoryName);
#endif
    int directoryFd = -1;
    try {
        directoryFd = openDirectoryAt(lease.storageFd, directoryName);
        const Identity identity = fstatIdentity(directoryFd, "fstat transaction");
        requireCondition(sameIdentity(identity, createdIdentity), "transaction substituted after mkdir");
        verifyEntry(lease.storageFd, directoryName, identity);
        const Identity ownerIdentity = createMarker(directoryFd, kOwnerMarker, kOwnerContents);
        syncFd(directoryFd, "fsync transaction ownership");
        auto transaction = std::make_shared<Transaction>();
        transaction->lease = lease.shared_from_this();
        transaction->directoryName = directoryName;
        transaction->directoryFd = directoryFd;
        transaction->directoryIdentity = createdIdentity;
        transaction->files.emplace(kOwnerMarker, ownerIdentity);
        transaction->sealed.emplace(kOwnerMarker, true);
        return transaction;
    } catch (...) {
        closeFd(directoryFd);
        try {
            const Identity rollbackIdentity = fstatAt(lease.storageFd, directoryName);
            if (sameIdentity(rollbackIdentity, createdIdentity) && isDirectory(rollbackIdentity)) {
                const int rollbackFd = openDirectoryAt(lease.storageFd, directoryName);
                bool empty = false;
                try {
                    requireCondition(sameIdentity(fstatIdentity(rollbackFd, "fstat transaction rollback"),
                                                  createdIdentity),
                                     "transaction rollback directory changed");
                    empty = isEmptyDirectory(rollbackFd);
                    verifyEntry(lease.storageFd, directoryName, createdIdentity);
                } catch (...) {
                    closeFd(rollbackFd);
                    throw;
                }
                closeFd(rollbackFd);
                if (empty) {
                    ::unlinkat(lease.storageFd, directoryName.c_str(), AT_REMOVEDIR);
                }
            }
        } catch (...) {
        }
        throw;
    }
}

void closeTransaction(Transaction& transaction) noexcept {
    if (transaction.active && transaction.lease != nullptr && transaction.lease->active) {
        try {
            abort(transaction);
        } catch (...) {
        }
    }
    closeFd(transaction.directoryFd);
    transaction.directoryFd = -1;
}

void ensureDirectory(Transaction& transaction, const std::string& relativePath) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    for (const auto& component : splitPath(relativePath)) {
        requireCondition(!isReservedMarkerName(component), "transaction marker name is reserved");
    }
    const int fd = ensureTrackedDirectory(transaction, relativePath);
    closeFd(fd);
}

int openNewFile(Transaction& transaction, const std::string& relativePath) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    requireTransactionActive(transaction);
    const auto components = splitPath(relativePath);
    for (const auto& component : components) {
        requireCondition(!isReservedMarkerName(component), "transaction marker name is reserved");
    }
    const std::string parent = relativePath.find_last_of('/') == std::string::npos
        ? ""
        : relativePath.substr(0, relativePath.find_last_of('/'));
    const std::string leaf = components.back();
    const int parentFd = ensureTrackedDirectory(transaction, parent);
    const int fd = ::openat(parentFd, leaf.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    const int saved = errno;
    closeFd(parentFd);
    errno = saved;
    if (fd < 0) failErrno("openat new file");
    try {
        const Identity identity = fstatIdentity(fd, "fstat new file");
        requireCondition(isRegular(identity), "new file is not regular");
        const int verificationFd = openTrackedDirectory(transaction, parent, true);
        try {
            verifyEntry(verificationFd, leaf, identity);
        } catch (...) {
            closeFd(verificationFd);
            throw;
        }
        closeFd(verificationFd);
        transaction.files.emplace(relativePath, identity);
        transaction.sealed.emplace(relativePath, false);
        return fd;
    } catch (...) {
        closeFd(fd);
        throw;
    }
}

void sealFile(Transaction& transaction, const std::string& relativePath, std::int64_t expectedSize) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    requireTransactionActive(transaction);
    requireCondition(expectedSize >= 0 && expectedSize <= kMaximumFileBytes, "sealed file size is invalid");
    const auto tracked = transaction.files.find(relativePath);
    requireCondition(tracked != transaction.files.end(), "file was not created by this transaction");
    requireCondition(!transaction.sealed[relativePath], "file is already sealed");
    int fd = openTrackedFile(transaction, relativePath, O_RDONLY);
    try {
        const Identity identity = fstatIdentity(fd, "fstat sealed file");
        requireCondition(isRegular(identity) && sameIdentity(identity, tracked->second), "sealed file identity changed");
        struct stat value {};
        if (::fstat(fd, &value) != 0) failErrno("fstat sealed file size");
        requireCondition(value.st_size == expectedSize, "sealed file size does not match");
        syncFd(fd, "fsync sealed file");
        struct stat afterSync {};
        if (::fstat(fd, &afterSync) != 0) failErrno("fstat sealed file after sync");
        requireCondition(sameIdentity(identityFromStat(afterSync), tracked->second) &&
                         afterSync.st_size == expectedSize,
                         "sealed file changed during sync");
        const std::string parent = relativePath.find_last_of('/') == std::string::npos
            ? ""
            : relativePath.substr(0, relativePath.find_last_of('/'));
        const int parentFd = openTrackedDirectory(transaction, parent, true);
        try {
            verifyEntry(parentFd, relativePath.substr(relativePath.find_last_of('/') == std::string::npos
                                                       ? 0 : relativePath.find_last_of('/') + 1),
                        tracked->second);
        } catch (...) {
            closeFd(parentFd);
            throw;
        }
        closeFd(parentFd);
        transaction.snapshots[relativePath] = snapshotFromStat(afterSync);
        closeFd(fd);
        transaction.sealed[relativePath] = true;
    } catch (...) {
        closeFd(fd);
        throw;
    }
}

std::vector<std::uint8_t> readFile(Transaction& transaction, const std::string& relativePath, std::int32_t maximumBytes) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    requireTransactionActive(transaction);
    requireCondition(maximumBytes >= 0, "maximum file size is invalid");
    const auto tracked = transaction.files.find(relativePath);
    requireCondition(tracked != transaction.files.end(), "unexpected transaction file");
    requireCondition(transaction.sealed[relativePath], "file is not sealed");
    const auto snapshot = transaction.snapshots.find(relativePath);
    requireCondition(snapshot != transaction.snapshots.end(), "sealed file snapshot is missing");
    int fd = openTrackedFile(transaction, relativePath, O_RDONLY);
    try {
        struct stat before {};
        if (::fstat(fd, &before) != 0) failErrno("fstat read file");
        requireCondition(sameIdentity(identityFromStat(before), tracked->second) &&
                         sameSnapshot(snapshot->second, before),
                         "transaction file changed after seal");
        std::vector<std::uint8_t> output;
        readExact(fd, output, static_cast<std::size_t>(maximumBytes));
        struct stat after {};
        if (::fstat(fd, &after) != 0) failErrno("fstat read file after read");
        requireCondition(sameSnapshot(snapshot->second, after), "transaction file changed during read");
        const std::string parent = relativePath.find_last_of('/') == std::string::npos
            ? ""
            : relativePath.substr(0, relativePath.find_last_of('/'));
        const std::string leaf = relativePath.substr(relativePath.find_last_of('/') == std::string::npos
                                                      ? 0 : relativePath.find_last_of('/') + 1);
        const int parentFd = openTrackedDirectory(transaction, parent, true);
        try {
            verifyEntry(parentFd, leaf, tracked->second);
        } catch (...) {
            closeFd(parentFd);
            throw;
        }
        closeFd(parentFd);
        closeFd(fd);
        fd = -1;
        verifyTransactionLayout(transaction);
        return output;
    } catch (...) {
        closeFd(fd);
        throw;
    }
}

void commit(Transaction& transaction) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    requireTransactionActive(transaction);
    verifyTransactionLayout(transaction);
    requireCondition(!markerMatches(transaction.directoryFd, kFormatMarker, kFormatContents),
                     "format marker already exists");
    requireCondition(!markerMatches(transaction.directoryFd, kCommitMarker, kCommitContents),
                     "commit marker already exists");
    const Identity formatIdentity = createMarker(transaction.directoryFd, kFormatMarker, kFormatContents);
    transaction.files.emplace(kFormatMarker, formatIdentity);
    transaction.sealed.emplace(kFormatMarker, true);
    verifyTransactionLayout(transaction);
    ScanResult result;
    scanCommittedDirectory(transaction.directoryFd, 0, result);
    requireCondition(result.userBytes <= kMaximumPackageBytes, "transaction exceeds package size limit");
    syncTransactionTree(transaction, transaction.directoryFd, "", 0);
    syncFd(transaction.directoryFd, "fsync transaction before commit");
    requireLeaseActive(*transaction.lease);
    verifyEntry(transaction.lease->storageFd, transaction.directoryName, transaction.directoryIdentity);
    syncFd(transaction.lease->storageFd, "fsync storage before commit marker");
    Identity commitIdentity;
    try {
        commitIdentity = createMarker(transaction.directoryFd, kCommitMarker, kCommitContents);
    } catch (...) {
        try {
            const Identity visibleIdentity = readMarkerIdentity(transaction.directoryFd, kCommitMarker, kCommitContents);
            transaction.committed = true;
            transaction.active = false;
            try {
                transaction.files.emplace(kCommitMarker, visibleIdentity);
                transaction.sealed.emplace(kCommitMarker, true);
            } catch (...) {
            }
        } catch (...) {
        }
        throw;
    }
    transaction.committed = true;
    transaction.active = false;
    transaction.files.emplace(kCommitMarker, commitIdentity);
    transaction.sealed.emplace(kCommitMarker, true);
#ifdef LIVE2D_PACKAGE_STORE_TESTING
    invokeAfterCommitMarkerHook();
#endif
    syncFd(transaction.directoryFd, "fsync transaction commit marker");
    verifyEntry(transaction.lease->storageFd, transaction.directoryName, transaction.directoryIdentity);
    syncFd(transaction.lease->storageFd, "fsync storage after commit");
}

void abort(Transaction& transaction) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    if (!transaction.active) return;
    requireCondition(transaction.lease != nullptr, "transaction has no lease");
    requireLeaseActive(*transaction.lease);
    requireCondition(markerMatches(transaction.directoryFd, kOwnerMarker, kOwnerContents),
                     "transaction ownership marker is invalid");
    const Identity cleanupIdentity = createMarker(transaction.directoryFd, kCleanupMarker, kCleanupContents);
    verifyEntry(transaction.directoryFd, kCleanupMarker, cleanupIdentity);
    syncFd(transaction.directoryFd, "fsync transaction cleanup marker");
    verifyEntry(transaction.lease->storageFd, transaction.directoryName, transaction.directoryIdentity);
    std::string cleanupName = std::string(kCleanupPrefix) + randomUuid();
    while (entryExistsAt(transaction.lease->storageFd, cleanupName)) {
        cleanupName = std::string(kCleanupPrefix) + randomUuid();
    }
    if (::renameat(transaction.lease->storageFd, transaction.directoryName.c_str(),
                   transaction.lease->storageFd, cleanupName.c_str()) != 0) failErrno("renameat transaction cleanup");
    verifyEntry(transaction.lease->storageFd, cleanupName, transaction.directoryIdentity);
    std::size_t removed = 0;
    removeDirectoryContents(transaction.directoryFd, kCleanupMarker, 0, removed);
    requireCondition(markerMatches(transaction.directoryFd, kCleanupMarker, kCleanupContents),
                     "transaction cleanup marker changed");
    if (::unlinkat(transaction.directoryFd, kCleanupMarker, 0) != 0) failErrno("unlinkat transaction cleanup marker");
    syncFd(transaction.directoryFd, "fsync transaction after abort");
    closeFd(transaction.directoryFd);
    transaction.directoryFd = -1;
    if (::unlinkat(transaction.lease->storageFd, cleanupName.c_str(), AT_REMOVEDIR) != 0) {
        failErrno("unlinkat transaction quarantine");
    }
    syncFd(transaction.lease->storageFd, "fsync storage after abort");
    transaction.active = false;
}

bool verifyCommittedPublication(Transaction& transaction) {
    std::lock_guard<std::mutex> lock(transaction.mutex);
    if (!transaction.committed) return false;
    requireCondition(!transaction.active, "committed transaction is still active");
    requireCondition(transaction.lease != nullptr, "committed transaction has no lease");
    requireLeaseActive(*transaction.lease);
    requireCondition(transaction.directoryFd >= 0, "committed transaction descriptor is closed");
    requireCondition(
        sameIdentity(fstatIdentity(transaction.directoryFd, "fstat committed transaction"),
                     transaction.directoryIdentity),
        "committed transaction descriptor identity changed"
    );
    verifyEntry(
        transaction.lease->storageFd,
        transaction.directoryName,
        transaction.directoryIdentity
    );
    requireCondition(markerMatches(transaction.directoryFd, kOwnerMarker, kOwnerContents),
                     "committed ownership marker is invalid");
    requireCondition(markerMatches(transaction.directoryFd, kFormatMarker, kFormatContents),
                     "committed format marker is invalid");
    requireCondition(markerMatches(transaction.directoryFd, kCommitMarker, kCommitContents),
                     "committed publication marker is invalid");
    requireCondition(!entryExistsAt(transaction.directoryFd, kCleanupMarker),
                     "committed transaction has cleanup ownership");
    verifyTransactionLayout(transaction);
    requireCondition(
        sameIdentity(fstatIdentity(transaction.directoryFd, "fstat verified committed transaction"),
                     transaction.directoryIdentity),
        "committed transaction changed during verification"
    );
    verifyEntry(
        transaction.lease->storageFd,
        transaction.directoryName,
        transaction.directoryIdentity
    );
    requireCondition(markerMatches(transaction.directoryFd, kCommitMarker, kCommitContents),
                     "committed publication marker changed during verification");
    return true;
}

PackageStats storedPackageStats(Lease& lease) {
    scavengeInternal(lease);
    PackageStats result;
    for (const auto& name : directoryEntries(lease.storageFd)) {
        if (name.rfind(kPackagePrefix, 0) != 0) continue;
        requireCondition(isPackageName(name), "suspicious package name");
        const Identity identity = fstatAt(lease.storageFd, name);
        requireCondition(isDirectory(identity), "suspicious package entry");
        const int packageFd = openDirectoryAt(lease.storageFd, name);
        try {
            requireCondition(markerMatches(packageFd, kOwnerMarker, kOwnerContents) &&
                             markerMatches(packageFd, kFormatMarker, kFormatContents) &&
                             markerMatches(packageFd, kCommitMarker, kCommitContents),
                             "package is not exactly committed");
            ScanResult scan;
            scanCommittedDirectory(packageFd, 0, scan);
            requireCondition(result.committedCount < kMaximumStoredPackages, "stored package count exceeded");
            requireCondition(result.totalBytes <= kMaximumStoredBytes - scan.storedBytes, "stored package bytes exceeded");
            ++result.committedCount;
            result.totalBytes += scan.storedBytes;
            verifyEntry(lease.storageFd, name, identity);
        } catch (...) {
            closeFd(packageFd);
            throw;
        }
        closeFd(packageFd);
    }
    return result;
}

bool discard(Lease& lease, const std::string& packageName, const std::string& manifestRelativePath) {
    requireLeaseActive(lease);
    requireCondition(isPackageName(packageName), "invalid package name");
    const auto components = splitPath(manifestRelativePath);
    requireCondition(!components.empty(), "manifest path is empty");
    requireCondition(endsWithModel3Json(manifestRelativePath),
                     "manifest path has an invalid suffix");
    const int packageFdCandidate = ::openat(
        lease.storageFd, packageName.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (packageFdCandidate < 0) {
        if (errno == ENOENT) return false;
        failErrno("openat discard package");
    }
    int packageFd = packageFdCandidate;
    try {
        const Identity packageIdentity = fstatIdentity(packageFd, "fstat discard package");
        verifyEntry(lease.storageFd, packageName, packageIdentity);
        requireCondition(markerMatches(packageFd, kOwnerMarker, kOwnerContents) &&
                         markerMatches(packageFd, kFormatMarker, kFormatContents) &&
                         markerMatches(packageFd, kCommitMarker, kCommitContents),
                         "discard requires an exactly committed package");
        const auto fileComponents = splitPath(manifestRelativePath);
        const std::string parent = manifestRelativePath.find_last_of('/') == std::string::npos
            ? ""
            : manifestRelativePath.substr(0, manifestRelativePath.find_last_of('/'));
        const std::string leaf = fileComponents.back();
        int parentFd = openRelativeDirectory(packageFd, parent);
        int manifestFd = ::openat(parentFd, leaf.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
        const int saved = errno;
        closeFd(parentFd);
        parentFd = -1;
        errno = saved;
        if (manifestFd < 0) failErrno("openat manifest");
        Identity manifestIdentity;
        try {
            manifestIdentity = fstatIdentity(manifestFd, "fstat manifest");
            closeFd(manifestFd);
            manifestFd = -1;
        } catch (...) {
            closeFd(manifestFd);
            throw;
        }
        requireCondition(isRegular(manifestIdentity), "manifest is not regular");
        requireCondition(isEmptyDirectory(packageFd) == false, "committed package is empty");
        closeFd(packageFd);
        packageFd = -1;
        removeOwnedDirectory(lease, packageName, packageIdentity, false);
        return true;
    } catch (...) {
        closeFd(packageFd);
        throw;
    }
}

}  // namespace live2d::package_store
