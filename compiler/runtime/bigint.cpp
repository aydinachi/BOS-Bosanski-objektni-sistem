#include "runtime/bigint.hpp"
#include "runtime/stdlib.hpp"

#include <algorithm>
#include <iomanip>
#include <limits>
#include <sstream>

namespace bos {

BigInt::BigInt(int64_t v) {
    if (v == 0) return;
    uint64_t mag = 0;
    if (v < 0) {
        negative_ = true;
        // Avoid UB for INT64_MIN
        mag = static_cast<uint64_t>(-(v + 1)) + 1ULL;
    } else {
        mag = static_cast<uint64_t>(v);
    }
    while (mag > 0) {
        limbs_.push_back(static_cast<uint32_t>(mag % BASE));
        mag /= BASE;
    }
    normalize();
}

void BigInt::normalize() {
    while (!limbs_.empty() && limbs_.back() == 0) {
        limbs_.pop_back();
    }
    if (limbs_.empty()) {
        negative_ = false;
    }
}

BigInt BigInt::fromString(const std::string& str, bool& ok) {
    ok = false;
    size_t i = 0;
    while (i < str.size() && (str[i] == ' ' || str[i] == '\t' || str[i] == '\r' || str[i] == '\n')) {
        ++i;
    }
    size_t end = str.size();
    while (end > i && (str[end - 1] == ' ' || str[end - 1] == '\t' || str[end - 1] == '\r' || str[end - 1] == '\n')) {
        --end;
    }
    if (i >= end) return BigInt();

    bool neg = false;
    if (str[i] == '-') {
        neg = true;
        ++i;
    } else if (str[i] == '+') {
        ++i;
    }
    if (i >= end) return BigInt();

    for (size_t k = i; k < end; ++k) {
        if (str[k] < '0' || str[k] > '9') return BigInt();
    }
    while (i < end && str[i] == '0') ++i;

    BigInt res;
    if (i == end) {
        ok = true;
        return res;
    }

    res.negative_ = neg;
    for (size_t pos = end; pos > i;) {
        size_t start = (pos >= i + 9) ? (pos - 9) : i;
        uint32_t val = 0;
        for (size_t k = start; k < pos; ++k) {
            val = val * 10U + static_cast<uint32_t>(str[k] - '0');
        }
        res.limbs_.push_back(val);
        pos = start;
    }
    res.normalize();
    ok = true;
    return res;
}

BigInt BigInt::fromStringOrZero(const std::string& str) {
    bool ok = false;
    BigInt v = fromString(str, ok);
    return ok ? v : BigInt();
}

BigInt BigInt::abs() const {
    BigInt res = *this;
    res.negative_ = false;
    return res;
}

std::string BigInt::toString() const {
    if (limbs_.empty()) return "0";
    std::ostringstream oss;
    if (negative_) oss << '-';
    oss << limbs_.back();
    for (size_t i = limbs_.size() - 1; i > 0; --i) {
        oss << std::setw(9) << std::setfill('0') << limbs_[i - 1];
    }
    return oss.str();
}

bool BigInt::fitsInInt64(int64_t& out) const {
    if (limbs_.empty()) {
        out = 0;
        return true;
    }
    if (limbs_.size() > 3) return false;
    uint64_t mag = 0;
    uint64_t mult = 1;
    for (size_t i = 0; i < limbs_.size(); ++i) {
        uint64_t term = static_cast<uint64_t>(limbs_[i]) * mult;
        if (i == 2 && limbs_[i] > 18ULL) return false;
        if (mag > std::numeric_limits<uint64_t>::max() - term) return false;
        mag += term;
        if (i + 1 < limbs_.size()) mult *= BASE;
    }
    if (!negative_) {
        if (mag > static_cast<uint64_t>(std::numeric_limits<int64_t>::max())) return false;
        out = static_cast<int64_t>(mag);
        return true;
    }
    const uint64_t minMag = static_cast<uint64_t>(std::numeric_limits<int64_t>::max()) + 1ULL;
    if (mag > minMag) return false;
    if (mag == minMag) {
        out = std::numeric_limits<int64_t>::min();
        return true;
    }
    out = -static_cast<int64_t>(mag);
    return true;
}

double BigInt::toDouble() const {
    return static_cast<double>(toLongDouble());
}

long double BigInt::toLongDouble() const {
    if (limbs_.empty()) return 0.0L;
    long double res = 0.0L;
    for (size_t i = limbs_.size(); i > 0; --i) {
        res = res * static_cast<long double>(BASE) + static_cast<long double>(limbs_[i - 1]);
    }
    return negative_ ? -res : res;
}

int BigInt::compareAbs(const BigInt& a, const BigInt& b) {
    if (a.limbs_.size() != b.limbs_.size()) {
        return a.limbs_.size() < b.limbs_.size() ? -1 : 1;
    }
    for (size_t i = a.limbs_.size(); i > 0; --i) {
        if (a.limbs_[i - 1] != b.limbs_[i - 1]) {
            return a.limbs_[i - 1] < b.limbs_[i - 1] ? -1 : 1;
        }
    }
    return 0;
}

int BigInt::compare(const BigInt& other) const {
    if (limbs_.empty() && other.limbs_.empty()) return 0;
    if (negative_ != other.negative_) return negative_ ? -1 : 1;
    int cmp = compareAbs(*this, other);
    return negative_ ? -cmp : cmp;
}

BigInt BigInt::addAbs(const BigInt& a, const BigInt& b) {
    BigInt res;
    size_t n = std::max(a.limbs_.size(), b.limbs_.size());
    res.limbs_.resize(n, 0);
    uint64_t carry = 0;
    for (size_t i = 0; i < n; ++i) {
        uint64_t sum = carry;
        if (i < a.limbs_.size()) sum += a.limbs_[i];
        if (i < b.limbs_.size()) sum += b.limbs_[i];
        res.limbs_[i] = static_cast<uint32_t>(sum % BASE);
        carry = sum / BASE;
    }
    if (carry > 0) res.limbs_.push_back(static_cast<uint32_t>(carry));
    res.normalize();
    return res;
}

BigInt BigInt::subAbs(const BigInt& a, const BigInt& b) {
    BigInt res;
    res.limbs_.resize(a.limbs_.size(), 0);
    int64_t borrow = 0;
    for (size_t i = 0; i < a.limbs_.size(); ++i) {
        int64_t diff = static_cast<int64_t>(a.limbs_[i]) - borrow - (i < b.limbs_.size() ? static_cast<int64_t>(b.limbs_[i]) : 0);
        if (diff < 0) {
            diff += BASE;
            borrow = 1;
        } else {
            borrow = 0;
        }
        res.limbs_[i] = static_cast<uint32_t>(diff);
    }
    res.normalize();
    return res;
}

void BigInt::divModAbs(const BigInt& a, const BigInt& b, BigInt& q, BigInt& r) {
    if (b.limbs_.empty()) {
        throw BosRuntimeException("Dijeljenje sa nulom nije dozvoljeno.", 101);
    }
    if (compareAbs(a, b) < 0) {
        q = BigInt();
        r = a.abs();
        return;
    }
    if (b.limbs_.size() == 1) {
        uint64_t d = b.limbs_[0];
        q.limbs_.assign(a.limbs_.size(), 0);
        q.negative_ = false;
        uint64_t rem = 0;
        for (size_t i = a.limbs_.size(); i > 0; --i) {
            uint64_t cur = rem * BASE + a.limbs_[i - 1];
            q.limbs_[i - 1] = static_cast<uint32_t>(cur / d);
            rem = cur % d;
        }
        q.normalize();
        r = BigInt(static_cast<int64_t>(rem));
        return;
    }

    // Knuth-like base-10^9 long division with binary search for each quotient limb
    q.limbs_.assign(a.limbs_.size(), 0);
    q.negative_ = false;
    r = BigInt();

    BigInt absB = b.abs();
    for (size_t i = a.limbs_.size(); i > 0; --i) {
        // r = r * BASE + a.limbs_[i - 1]
        if (!r.limbs_.empty()) {
            r.limbs_.insert(r.limbs_.begin(), a.limbs_[i - 1]);
        } else if (a.limbs_[i - 1] != 0) {
            r.limbs_.push_back(a.limbs_[i - 1]);
        }
        r.normalize();

        uint32_t lo = 0, hi = BASE - 1, best = 0;
        while (lo <= hi) {
            uint32_t mid = lo + (hi - lo) / 2;
            BigInt prod = absB * BigInt(static_cast<int64_t>(mid));
            int cmp = compareAbs(prod, r);
            if (cmp <= 0) {
                best = mid;
                lo = mid + 1;
            } else {
                if (mid == 0) break;
                hi = mid - 1;
            }
        }
        q.limbs_[i - 1] = best;
        if (best > 0) {
            r = subAbs(r, absB * BigInt(static_cast<int64_t>(best)));
        }
    }
    q.normalize();
    r.normalize();
}

BigInt BigInt::operator-() const {
    BigInt res = *this;
    if (!res.limbs_.empty()) res.negative_ = !res.negative_;
    return res;
}

BigInt BigInt::operator+(const BigInt& other) const {
    if (negative_ == other.negative_) {
        BigInt res = addAbs(*this, other);
        res.negative_ = negative_;
        res.normalize();
        return res;
    }
    if (compareAbs(*this, other) >= 0) {
        BigInt res = subAbs(*this, other);
        res.negative_ = negative_;
        res.normalize();
        return res;
    }
    BigInt res = subAbs(other, *this);
    res.negative_ = other.negative_;
    res.normalize();
    return res;
}

BigInt BigInt::operator-(const BigInt& other) const {
    return *this + (-other);
}

BigInt BigInt::operator*(const BigInt& other) const {
    if (limbs_.empty() || other.limbs_.empty()) return BigInt();
    BigInt res;
    res.limbs_.assign(limbs_.size() + other.limbs_.size(), 0);
    for (size_t i = 0; i < limbs_.size(); ++i) {
        uint64_t carry = 0;
        for (size_t j = 0; j < other.limbs_.size(); ++j) {
            uint64_t cur = res.limbs_[i + j] + static_cast<uint64_t>(limbs_[i]) * other.limbs_[j] + carry;
            res.limbs_[i + j] = static_cast<uint32_t>(cur % BASE);
            carry = cur / BASE;
        }
        if (carry > 0) {
            res.limbs_[i + other.limbs_.size()] += static_cast<uint32_t>(carry);
        }
    }
    res.negative_ = (negative_ != other.negative_);
    res.normalize();
    return res;
}

BigInt BigInt::operator/(const BigInt& other) const {
    BigInt q, r;
    divModAbs(*this, other, q, r);
    q.negative_ = (negative_ != other.negative_);
    q.normalize();
    return q;
}

BigInt BigInt::operator%(const BigInt& other) const {
    if (other.limbs_.empty()) {
        throw BosRuntimeException("Dijeljenje sa nulom (ostatak '%') nije dozvoljeno.", 102);
    }
    BigInt q, r;
    divModAbs(*this, other, q, r);
    r.negative_ = negative_;
    r.normalize();
    return r;
}

} // namespace bos
