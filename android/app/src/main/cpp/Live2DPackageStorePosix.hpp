#pragma once

#include <cstdint>
#include <chrono>
#include <memory>
#include <string>
#ifdef LIVE2D_PACKAGE_STORE_TESTING
#include <functional>
#endif
#include <vector>

namespace live2d::package_store {

struct Lease;
struct Transaction;

struct PackageStats {
    std::int64_t committedCount = 0;
    std::int64_t totalBytes = 0;
};

#ifdef LIVE2D_PACKAGE_STORE_TESTING
using AfterMkdirHook = std::function<void(const std::string& relativeName)>;
void setAfterMkdirHook(AfterMkdirHook hook);
using AfterCommitMarkerHook = std::function<void()>;
void setAfterCommitMarkerHook(AfterCommitMarkerHook hook);
using AfterCommitMarkerInternalHook = std::function<void()>;
void setAfterCommitMarkerInternalHook(AfterCommitMarkerInternalHook hook);
#endif

std::shared_ptr<Lease> acquire(
    const std::string& parentPath,
    const std::string& storageName,
    std::chrono::milliseconds lockTimeout = std::chrono::seconds(30)
);
void release(Lease& lease) noexcept;
void scavenge(Lease& lease);

std::shared_ptr<Transaction> createTransaction(Lease& lease, const std::string& directoryName);
void closeTransaction(Transaction& transaction) noexcept;
void ensureDirectory(Transaction& transaction, const std::string& relativePath);
int openNewFile(Transaction& transaction, const std::string& relativePath);
void sealFile(Transaction& transaction, const std::string& relativePath, std::int64_t expectedSize);
std::vector<std::uint8_t> readFile(
    Transaction& transaction,
    const std::string& relativePath,
    std::int32_t maximumBytes
);
void commit(Transaction& transaction);
void abort(Transaction& transaction);
bool verifyCommittedPublication(Transaction& transaction);

PackageStats storedPackageStats(Lease& lease);
bool discard(Lease& lease, const std::string& packageName, const std::string& manifestRelativePath);

}  // namespace live2d::package_store
