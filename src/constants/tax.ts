export interface GstSlab {
  rate: number;
  label: string;
  description: string;
}

export const GST_SLABS: readonly GstSlab[] = [
  { rate: 0, label: '0%', description: 'Exempt (Milk, Fresh Vegetables, Grains)' },
  { rate: 5, label: '5%', description: 'Essential Groceries (Flour, Edible Oil, Sugar)' },
  { rate: 12, label: '12%', description: 'Packaged Foods (Butter, Ghee, Fruit Juice)' },
  { rate: 18, label: '18%', description: 'Household & FMCG (Soaps, Detergents, Shampoos)' },
] as const;

export const DEFAULT_GST_RATE = 5;
