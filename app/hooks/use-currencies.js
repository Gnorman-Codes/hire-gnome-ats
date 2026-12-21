import { useEffect, useState } from 'react';
import { DEFAULT_CURRENCIES, DEFAULT_CURRENCY } from '@/lib/currencies';

export default function useCurrencies() {
 const [settings, setSettings] = useState({ currencies: DEFAULT_CURRENCIES, defaultCurrency: DEFAULT_CURRENCY, loaded: false });
 useEffect(() => {
  let active = true;
  fetch('/api/system-settings', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).then(data => {
   if (active) setSettings({ currencies: Array.isArray(data.availableCurrencies) ? data.availableCurrencies : DEFAULT_CURRENCIES, defaultCurrency: data.defaultCurrency || DEFAULT_CURRENCY, loaded: true });
  }).catch(() => { if (active) setSettings(s => ({ ...s, loaded: true })); });
  return () => { active = false; };
 }, []);
 return settings;
}
