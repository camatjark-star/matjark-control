export type CodPartnerItem = {
  sku: string;
  quantity: number;
  price: number;
  product_url?: string | null;
};

export type CodPartnerLeadOrderRequest = {
  order_date?: string;
  order_reference?: string;
  store_id?: number | null;
  warehouse: string;
  customer_name: string;
  customer_phone1?: string;
  customer_phone2?: string | null;
  customer_email?: string | null;
  customer_country: string;
  customer_city?: string | null;
  customer_zone?: string | null;
  customer_province?: string | null;
  customer_address?: string | null;
  items: CodPartnerItem[];
  currency: string;
  note?: string | null;
  time_call?: string | null;
  longitude?: string | null;
  latitude?: string | null;
};

export type CodPartnerAreas = Record<
  string,
  { cities: Record<string, { zones: string[] }> }
>;

export type CodPartnerCreatedResponse = {
  success: boolean;
  message?: string;
  data?: { id?: number; reference?: string; created_at?: string };
};

export type CodPartnerWebhookPayload = {
  reference: string;
  order_status: string;
  shipment_status: string;
  fulfilled_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
};

export type CodPartnerTokenResponse = {
  token_type: "Bearer";
  expires_in: number;
  access_token: string;
  refresh_token?: string;
};
