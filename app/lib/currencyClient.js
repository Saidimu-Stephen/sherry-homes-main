/** @format */
"use client";

import { useCallback, useEffect, useState } from "react";

const CURRENCY_STORAGE_KEY = "tavanihomes_currency";
const CURRENCY_EVENT = "tavanihomes-currency-change";
const globalForRate = typeof window !== "undefined" ? window : globalThis;

export function readStoredCurrency() {
  if (typeof window === "undefined") return "USD";
  try {
    const raw = localStorage.getItem(CURRENCY_STORAGE_KEY);
    return raw === "KES" ? "KES" : "USD";
  } catch {
    return "USD";
  }
}

export function setStoredCurrency(nextCurrency) {
  if (typeof window === "undefined") return;
  const clean = nextCurrency === "KES" ? "KES" : "USD";
  try {
    localStorage.setItem(CURRENCY_STORAGE_KEY, clean);
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new Event(CURRENCY_EVENT));
}

export function convertAmount(usdAmount, currency = "USD", usdToKesRate = 129) {
  const num = Number(usdAmount) || 0;
  if (currency === "KES") {
    return Math.round(num * (Number(usdToKesRate) > 0 ? Number(usdToKesRate) : 129));
  }
  return Math.round(num);
}

export function formatDisplayPrice(
  usdAmount,
  currency = "USD",
  usdToKesRate = 129
) {
  const num = Number(usdAmount) || 0;
  if (currency === "KES") {
    const kes = Math.round(
      num * (Number(usdToKesRate) > 0 ? Number(usdToKesRate) : 129)
    );
    return `KSh ${kes.toLocaleString()}`;
  }
  return `$${num.toLocaleString()}`;
}

export function useCurrency() {
  const [currency, setCurrencyState] = useState("USD");
  const [usdToKesRate, setUsdToKesRate] = useState(
    () => Number(globalForRate.__tavaniUsdToKesRate) || 129
  );

  const sync = useCallback(() => {
    setCurrencyState(readStoredCurrency());
  }, []);

  useEffect(() => {
    sync();
    const onChange = () => sync();
    window.addEventListener(CURRENCY_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CURRENCY_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [sync]);

  useEffect(() => {
    if (globalForRate.__tavaniUsdRateFetched) return;
    globalForRate.__tavaniUsdRateFetched = true;
    fetch("/api/payments/status?gateways=true")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const rate = Number(data?.gateways?.usdToKesRate);
        if (Number.isFinite(rate) && rate > 0) {
          globalForRate.__tavaniUsdToKesRate = rate;
          setUsdToKesRate(rate);
        }
      })
      .catch(() => {});
  }, []);

  const setCurrency = useCallback((next) => {
    setStoredCurrency(next);
    setCurrencyState(next === "KES" ? "KES" : "USD");
  }, []);

  const formatPrice = useCallback(
    (usdAmount) => formatDisplayPrice(usdAmount, currency, usdToKesRate),
    [currency, usdToKesRate]
  );

  return {
    currency,
    setCurrency,
    usdToKesRate,
    formatPrice,
  };
}
