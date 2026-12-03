#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace bos {

class BigInt {
public:
    BigInt() = default;
    explicit BigInt(int64_t v);

    static BigInt fromString(const std::string& str, bool& ok);
    static BigInt fromStringOrZero(const std::string& str);

    bool isZero() const { return limbs_.empty(); }
    bool isNegative() const { return negative_ && !limbs_.empty(); }
    BigInt abs() const;

    std::string toString() const;
    bool fitsInInt64(int64_t& out) const;
    double toDouble() const;
    long double toLongDouble() const;

    int compare(const BigInt& other) const;

    BigInt operator-() const;
    BigInt operator+(const BigInt& other) const;
    BigInt operator-(const BigInt& other) const;
    BigInt operator*(const BigInt& other) const;
    BigInt operator/(const BigInt& other) const;
    BigInt operator%(const BigInt& other) const;

    bool operator==(const BigInt& other) const { return compare(other) == 0; }
    bool operator!=(const BigInt& other) const { return compare(other) != 0; }
    bool operator<(const BigInt& other) const { return compare(other) < 0; }
    bool operator<=(const BigInt& other) const { return compare(other) <= 0; }
    bool operator>(const BigInt& other) const { return compare(other) > 0; }
    bool operator>=(const BigInt& other) const { return compare(other) >= 0; }

private:
    static constexpr uint32_t BASE = 1000000000U; // 10^9

    bool negative_ = false;
    std::vector<uint32_t> limbs_; // little-endian base 10^9

    void normalize();
    static int compareAbs(const BigInt& a, const BigInt& b);
    static BigInt addAbs(const BigInt& a, const BigInt& b);
    static BigInt subAbs(const BigInt& a, const BigInt& b); // assumes |a| >= |b|
    static void divModAbs(const BigInt& a, const BigInt& b, BigInt& q, BigInt& r);
};

} // namespace bos
