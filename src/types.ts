export type Condition = 'new' | 'like_new' | 'good' | 'fair' | 'poor' | 'any';

export interface Criteria {
  id: string;
  query: string;
  brand_allow?: string[];
  brand_block?: string[];
  size_allow?: string[];
  price_min?: number;
  price_max?: number;
  condition?: Condition[];
  exclude_keywords?: string[];
  max_age_days?: number;
  notes?: string;
  // v0.4: optional Claude vision scoring
  llm_min_score?: number;  // 0-10; items must score >= this to notify
  llm_notes?: string;      // extra guidance to Claude (overrides `notes` for scoring)
}

export interface Item {
  id: string;
  name: string;
  price: number;
  thumbnail?: string;
  url: string;
  status: 'on_sale' | 'sold_out' | string;
  condition?: string;
  brand?: string;
  size?: string;
  seen_at: number;
}

export interface Decision {
  match: boolean;
  reasons: string[];
}

export interface Spend {
  id: string;
  item_id: string;
  criteria_id: string;
  amount: number;
  status: 'proposed' | 'approved' | 'denied' | 'executed' | 'failed';
  reason?: string;
  created_at: number;
}
