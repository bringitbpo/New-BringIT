// BringIT's stores and the IDs each platform uses for them. File names start with the store code (BT_, TB_ ...).
// Store names other than Bartow are taken from the addresses in the reports: confirm with Fahad.

export type StoreCode = 'BT' | 'TB' | 'HB' | 'ST' | 'WD';

export interface StoreConfig {
  code: StoreCode;
  name: string;
  /** Cold Stone store number (Focus, Sygma, DoorDash, Grubhub, Uber Eats). */
  cscStoreNumber: string;
  /** Brands sold here. CSC = Cold Stone (Focus, Sygma); WP = Wetzel's Pretzels (Toast, PFG). */
  brands: ('CSC' | 'WP')[];
  /** Wetzel's Pretzels IDs on Uber Eats, when the store has one. */
  wpIds: string[];
  shift4MerchantIds: string[];
  address: string;
}

export const STORES: StoreConfig[] = [
  { code: 'BT', name: 'Bartow', brands: ['CSC', 'WP'], cscStoreNumber: '23812', wpIds: ['S-937'], shift4MerchantIds: ['0022686483'], address: '2069 Bartow Ave, Bronx, NY' },
  { code: 'TB', name: 'Turnbull', brands: ['CSC', 'WP'], cscStoreNumber: '24076', wpIds: ['S906'], shift4MerchantIds: ['0022847754'], address: '1957 Turnbull Ave, Bronx, NY' },
  { code: 'HB', name: 'Howard Beach', brands: ['CSC'], cscStoreNumber: '21328', wpIds: [], shift4MerchantIds: ['0022687564'], address: '157-14 Cross Bay Blvd, Howard Beach, NY' },
  { code: 'ST', name: 'Smithtown', brands: ['CSC'], cscStoreNumber: '24100', wpIds: [], shift4MerchantIds: ['0022707123'], address: '44 E Main St, Smithtown, NY' },
  { code: 'WD', name: 'Waldorf', brands: ['CSC'], cscStoreNumber: '21301', wpIds: [], shift4MerchantIds: ['0022680221'], address: '3063 Waldorf Market Pl, Waldorf, MD' },
];

export function storeByCode(code: string): StoreConfig | undefined {
  return STORES.find((s) => s.code === code.toUpperCase());
}

export function storeByNumber(n: string): StoreConfig | undefined {
  const id = n.trim();
  return STORES.find((s) => s.cscStoreNumber === id || s.wpIds.includes(id) || s.shift4MerchantIds.includes(id));
}

/** Matches a platform store name or address ("...Bartow Ave...") to a store when the ID is missing. */
export function storeByText(text: string): StoreConfig | undefined {
  const t = text.toLowerCase();
  return STORES.find((s) => t.includes(s.address.split(',')[0].toLowerCase().replace(/ ave$| blvd$| st$| pl$/, '')));
}
