"""World currency catalog and USD-pivoted exchange rate conversion with TTL cache."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import threading
import time
from typing import Any

import httpx

LIVE_RATES_URL = "https://open.er-api.com/v6/latest/USD"
RATES_TTL_SECONDS = 3600

# All active ISO 4217 world currencies: (code, name, symbol, fallback_units_per_usd)
WORLD_CURRENCY_DATA: list[tuple[str, str, str, float]] = [
    ("INR", "Indian Rupee", "₹", 86.50),
    ("USD", "US Dollar", "$", 1.00),
    ("EUR", "Euro", "€", 0.92),
    ("GBP", "British Pound", "£", 0.79),
    ("AED", "UAE Dirham", "د.إ", 3.6725),
    ("SAR", "Saudi Riyal", "﷼", 3.75),
    ("JPY", "Japanese Yen", "¥", 152.00),
    ("AUD", "Australian Dollar", "A$", 1.56),
    ("CAD", "Canadian Dollar", "C$", 1.40),
    ("CHF", "Swiss Franc", "CHF", 0.88),
    ("CNY", "Chinese Yuan", "¥", 7.24),
    ("SGD", "Singapore Dollar", "S$", 1.34),
    ("HKD", "Hong Kong Dollar", "HK$", 7.78),
    ("NZD", "New Zealand Dollar", "NZ$", 1.69),
    ("KRW", "South Korean Won", "₩", 1420.00),
    ("AFN", "Afghan Afghani", "؋", 70.50),
    ("ALL", "Albanian Lek", "L", 91.50),
    ("DZD", "Algerian Dinar", "دج", 134.00),
    ("AOA", "Angolan Kwanza", "Kz", 915.00),
    ("ARS", "Argentine Peso", "$", 1040.00),
    ("AMD", "Armenian Dram", "֏", 392.00),
    ("AWG", "Aruban Florin", "ƒ", 1.79),
    ("AZN", "Azerbaijani Manat", "₼", 1.70),
    ("BSD", "Bahamian Dollar", "B$", 1.00),
    ("BHD", "Bahraini Dinar", ".د.ب", 0.376),
    ("BDT", "Bangladeshi Taka", "৳", 121.00),
    ("BBD", "Barbadian Dollar", "Bds$", 2.00),
    ("BYN", "Belarusian Ruble", "Br", 3.27),
    ("BZD", "Belize Dollar", "BZ$", 2.00),
    ("BMD", "Bermudian Dollar", "$", 1.00),
    ("BTN", "Bhutanese Ngultrum", "Nu.", 86.50),
    ("BOB", "Bolivian Boliviano", "Bs.", 6.91),
    ("BAM", "Bosnia-Herzegovina Mark", "KM", 1.80),
    ("BWP", "Botswanan Pula", "P", 13.70),
    ("BRL", "Brazilian Real", "R$", 5.85),
    ("BND", "Brunei Dollar", "B$", 1.34),
    ("BGN", "Bulgarian Lev", "лв", 1.80),
    ("BIF", "Burundian Franc", "FBu", 2950.00),
    ("KHR", "Cambodian Riel", "៛", 4050.00),
    ("CVE", "Cape Verdean Escudo", "$", 101.50),
    ("KYD", "Cayman Islands Dollar", "$", 0.82),
    ("XAF", "Central African CFA Franc", "FCFA", 603.00),
    ("XPF", "CFP Franc", "₣", 110.00),
    ("CLP", "Chilean Peso", "$", 975.00),
    ("COP", "Colombian Peso", "$", 4320.00),
    ("KMF", "Comorian Franc", "CF", 453.00),
    ("CDF", "Congolese Franc", "FC", 2850.00),
    ("CRC", "Costa Rican Colón", "₡", 510.00),
    ("CUP", "Cuban Peso", "$", 24.00),
    ("CZK", "Czech Koruna", "Kč", 23.80),
    ("DKK", "Danish Krone", "kr", 6.86),
    ("DJF", "Djiboutian Franc", "Fdj", 177.72),
    ("DOP", "Dominican Peso", "RD$", 61.50),
    ("XCD", "East Caribbean Dollar", "EC$", 2.70),
    ("EGP", "Egyptian Pound", "E£", 50.50),
    ("ERN", "Eritrean Nakfa", "Nfk", 15.00),
    ("SZL", "Eswatini Lilangeni", "E", 18.20),
    ("ETB", "Ethiopian Birr", "Br", 126.00),
    ("FKP", "Falkland Islands Pound", "£", 0.79),
    ("FJD", "Fijian Dollar", "FJ$", 2.28),
    ("GMD", "Gambian Dalasi", "D", 71.00),
    ("GEL", "Georgian Lari", "₾", 2.78),
    ("GHS", "Ghanaian Cedi", "₵", 15.40),
    ("GIP", "Gibraltar Pound", "£", 0.79),
    ("GTQ", "Guatemalan Quetzal", "Q", 7.72),
    ("GNF", "Guinean Franc", "FG", 8600.00),
    ("GYD", "Guyanese Dollar", "G$", 209.00),
    ("HTG", "Haitian Gourde", "G", 131.00),
    ("HNL", "Honduran Lempira", "L", 25.40),
    ("HUF", "Hungarian Forint", "Ft", 385.00),
    ("ISK", "Icelandic Króna", "kr", 139.00),
    ("IDR", "Indonesian Rupiah", "Rp", 16200.00),
    ("IRR", "Iranian Rial", "﷼", 42100.00),
    ("IQD", "Iraqi Dinar", "ع.د", 1310.00),
    ("ILS", "Israeli New Shekel", "₪", 3.68),
    ("JMD", "Jamaican Dollar", "J$", 157.00),
    ("JOD", "Jordanian Dinar", "JD", 0.709),
    ("KZT", "Kazakhstani Tenge", "₸", 515.00),
    ("KES", "Kenyan Shilling", "KSh", 129.00),
    ("KWD", "Kuwaiti Dinar", "KD", 0.308),
    ("KGS", "Kyrgystani Som", "с", 87.00),
    ("LAK", "Laotian Kip", "₭", 21800.00),
    ("LBP", "Lebanese Pound", "ل.ل", 89500.00),
    ("LSL", "Lesotho Loti", "L", 18.20),
    ("LRD", "Liberian Dollar", "L$", 198.00),
    ("LYD", "Libyan Dinar", "LD", 4.88),
    ("MOP", "Macanese Pataca", "MOP$", 8.01),
    ("MGA", "Malagasy Ariary", "Ar", 4650.00),
    ("MWK", "Malawian Kwacha", "MK", 1735.00),
    ("MYR", "Malaysian Ringgit", "RM", 4.44),
    ("MVR", "Maldivian Rufiyaa", "Rf", 15.40),
    ("MRU", "Mauritanian Ouguiya", "UM", 39.80),
    ("MUR", "Mauritian Rupee", "₨", 46.20),
    ("MXN", "Mexican Peso", "MX$", 20.30),
    ("MDL", "Moldovan Leu", "L", 18.30),
    ("MNT", "Mongolian Tugrik", "₮", 3420.00),
    ("MAD", "Moroccan Dirham", "MAD", 9.95),
    ("MZN", "Mozambican Metical", "MT", 63.90),
    ("MMK", "Myanmar Kyat", "K", 2100.00),
    ("NAD", "Namibian Dollar", "N$", 18.20),
    ("NPR", "Nepalese Rupee", "रू", 138.40),
    ("ANG", "Netherlands Antillean Guilder", "ƒ", 1.79),
    ("NIO", "Nicaraguan Córdoba", "C$", 36.80),
    ("NGN", "Nigerian Naira", "₦", 1540.00),
    ("MKD", "North Macedonian Denar", "ден", 56.60),
    ("NOK", "Norwegian Krone", "kr", 11.10),
    ("OMR", "Omani Rial", "﷼", 0.385),
    ("PKR", "Pakistani Rupee", "₨", 278.50),
    ("PAB", "Panamanian Balboa", "B/.", 1.00),
    ("PGK", "Papua New Guinean Kina", "K", 4.02),
    ("PYG", "Paraguayan Guarani", "₲", 7850.00),
    ("PEN", "Peruvian Sol", "S/", 3.74),
    ("PHP", "Philippine Peso", "₱", 58.20),
    ("PLN", "Polish Zloty", "zł", 4.02),
    ("QAR", "Qatari Rial", "﷼", 3.64),
    ("RON", "Romanian Leu", "lei", 4.58),
    ("RUB", "Russian Ruble", "₽", 96.00),
    ("RWF", "Rwandan Franc", "FRw", 1380.00),
    ("SHP", "Saint Helena Pound", "£", 0.79),
    ("WST", "Samoan Tala", "WS$", 2.79),
    ("STN", "São Tomé & Príncipe Dobra", "Db", 22.60),
    ("RSD", "Serbian Dinar", "дин.", 108.00),
    ("SCR", "Seychellois Rupee", "₨", 14.30),
    ("SLE", "Sierra Leonean Leone", "Le", 22.70),
    ("SBD", "Solomon Islands Dollar", "SI$", 8.45),
    ("SOS", "Somali Shilling", "Sh", 571.00),
    ("ZAR", "South African Rand", "R", 18.20),
    ("SSP", "South Sudanese Pound", "£", 3900.00),
    ("LKR", "Sri Lankan Rupee", "Rs", 296.00),
    ("SDG", "Sudanese Pound", "SDG", 601.00),
    ("SRD", "Surinamese Dollar", "$", 35.50),
    ("SEK", "Swedish Krona", "kr", 10.70),
    ("SYP", "Syrian Pound", "£", 13000.00),
    ("TWD", "New Taiwan Dollar", "NT$", 32.50),
    ("TJS", "Tajikistani Somoni", "ЅМ", 10.85),
    ("TZS", "Tanzanian Shilling", "TSh", 2610.00),
    ("THB", "Thai Baht", "฿", 34.10),
    ("TOP", "Tongan Paʻanga", "T$", 2.38),
    ("TTD", "Trinidad & Tobago Dollar", "TT$", 6.78),
    ("TND", "Tunisian Dinar", "DT", 3.15),
    ("TRY", "Turkish Lira", "₺", 35.40),
    ("TMT", "Turkmenistani Manat", "m", 3.50),
    ("UGX", "Ugandan Shilling", "USh", 3670.00),
    ("UAH", "Ukrainian Hryvnia", "₴", 41.50),
    ("UYU", "Uruguayan Peso", "$U", 43.20),
    ("UZS", "Uzbekistani Som", "so'm", 12900.00),
    ("VUV", "Vanuatu Vatu", "VT", 121.00),
    ("VES", "Venezuelan Bolívar", "Bs.", 52.00),
    ("VND", "Vietnamese Dong", "₫", 25400.00),
    ("XOF", "West African CFA Franc", "CFA", 603.00),
    ("YER", "Yemeni Rial", "﷼", 249.00),
    ("ZMW", "Zambian Kwacha", "ZK", 27.90),
    ("ZWG", "Zimbabwe Gold", "ZiG", 26.20),
]

FALLBACK_RATES_USD: dict[str, float] = {
    code: rate for code, _, _, rate in WORLD_CURRENCY_DATA
}

WORLD_CURRENCIES: list[dict[str, str]] = [
    {"code": code, "name": name, "symbol": sym}
    for code, name, sym, _ in WORLD_CURRENCY_DATA
]

_cache_lock = threading.Lock()
_cached_rates: dict[str, float] = dict(FALLBACK_RATES_USD)
_cached_source: str = "fallback"
_cached_fetched_at: float = 0.0


def _merge_live_rates(payload: dict[str, Any]) -> dict[str, float]:
    """Overlay live USD-based rates onto the fallback table for complete coverage."""
    merged = dict(FALLBACK_RATES_USD)
    api_rates = payload.get("rates")
    if isinstance(api_rates, dict):
        for code, val in api_rates.items():
            if isinstance(code, str) and len(code) == 3 and code.isalpha():
                try:
                    rate = float(val)
                    if rate > 0:
                        merged[code.upper()] = rate
                except (TypeError, ValueError):
                    continue
    merged["USD"] = 1.0
    return merged


async def get_exchange_rates_async(force_refresh: bool = False) -> tuple[dict[str, float], str]:
    """Return cached or freshly fetched USD-base rates with silent offline fallback."""
    global _cached_rates, _cached_source, _cached_fetched_at
    now = time.monotonic()
    with _cache_lock:
        if not force_refresh and _cached_fetched_at > 0 and (now - _cached_fetched_at) < RATES_TTL_SECONDS:
            return dict(_cached_rates), _cached_source

    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            resp = await client.get(LIVE_RATES_URL)
            if resp.status_code == 200:
                data = resp.json()
                if data.get("result") == "success" and isinstance(data.get("rates"), dict):
                    merged = _merge_live_rates(data)
                    with _cache_lock:
                        _cached_rates = merged
                        _cached_source = "live"
                        _cached_fetched_at = time.monotonic()
                    return dict(merged), "live"
    except Exception:
        pass

    with _cache_lock:
        return dict(_cached_rates), _cached_source


def get_cached_rates() -> tuple[dict[str, float], str]:
    """Synchronously return the current cached (or fallback) exchange rate table."""
    with _cache_lock:
        return dict(_cached_rates), _cached_source


_TWO_DP = Decimal("0.01")


def _to_decimal(value: Any, fallback: str = "0") -> Decimal:
    """Convert numeric inputs safely into finite Decimal values."""
    if isinstance(value, Decimal):
        return value if value.is_finite() else Decimal(fallback)
    try:
        dec = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal(fallback)
    return dec if dec.is_finite() else Decimal(fallback)


def convert_amount(
    amount: float | Decimal,
    from_currency: str,
    to_currency: str,
    rates_per_usd: dict[str, float] | None = None,
) -> float:
    """Convert an amount between two currencies with exact Decimal USD-pivot math."""
    amt_dec = _to_decimal(amount)
    src = (from_currency or "USD").strip().upper()
    dst = (to_currency or src).strip().upper()
    if src == dst:
        return float(amt_dec.quantize(_TWO_DP, rounding=ROUND_HALF_UP))

    table = rates_per_usd or get_cached_rates()[0]
    src_rate = table.get(src)
    dst_rate = table.get(dst)
    if not src_rate or not dst_rate or src_rate <= 0 or dst_rate <= 0:
        return float(amt_dec.quantize(_TWO_DP, rounding=ROUND_HALF_UP))

    usd_value = amt_dec / _to_decimal(src_rate, "1")
    converted = usd_value * _to_decimal(dst_rate, "1")
    return float(converted.quantize(_TWO_DP, rounding=ROUND_HALF_UP))
