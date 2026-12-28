export type DropshippingProviderCode = "aliexpress" | "cj" | "alibaba" | "dsers" | "1688" | "temu";
export type DropshippingCapability =
  | "search_products"
  | "read_product"
  | "read_variants"
  | "read_inventory"
  | "read_shipping_quote"
  | "create_supplier_order"
  | "read_tracking"
  | "webhooks";

export type ProviderReadiness = "pending_credentials" | "pending_approval" | "unsupported_current_api";

export type ProviderDefinition = {
  code: DropshippingProviderCode;
  nameAr: string;
  readiness: ProviderReadiness;
  supportedCapabilities: readonly DropshippingCapability[];
  explanationAr: string;
};

/** Capabilities listed here have real server-side request implementations. */
export const dropshippingProviders: Record<DropshippingProviderCode, ProviderDefinition> = {
  aliexpress: {
    code: "aliexpress",
    nameAr: "AliExpress",
    readiness: "unsupported_current_api",
    supportedCapabilities: [],
    explanationAr: "توثيق Dropshipping API المتاح من Open Platform يضع هذا المسار ضمن التوثيق المهجور؛ لن تُرسل إليه طلبات.",
  },
  cj: {
    code: "cj",
    nameAr: "CJdropshipping",
    readiness: "pending_credentials",
    supportedCapabilities: ["search_products", "read_product", "read_variants", "read_inventory", "read_shipping_quote", "create_supplier_order"],
    explanationAr: "تُنشأ طلبات المورد غير المدفوعة بعد اعتماد المسؤول فقط؛ يلزم اتصال CJ صالح، ويظل الدفع من رصيد CJ يدويًا.",
  },
  alibaba: {
    code: "alibaba",
    nameAr: "Alibaba.com",
    readiness: "pending_approval",
    supportedCapabilities: [],
    explanationAr: "يتطلب ربطًا ومجموعة صلاحيات يوافق عليها Open Platform. لم يتم اعتماد صلاحيات التوريد لهذا التطبيق بعد.",
  },
  dsers: {
    code: "dsers",
    nameAr: "DSers",
    readiness: "pending_approval",
    supportedCapabilities: [],
    explanationAr: "واجهات DSers الحالية مخصصة لتطبيق Channel أو Supplier مع اعتماد المطور؛ لا يوجد حساب تطبيق معتمد لهذا المشروع.",
  },
  "1688": {
    code: "1688",
    nameAr: "1688",
    readiness: "pending_approval",
    supportedCapabilities: [],
    explanationAr: "لا يوجد اتصال رسمي معتمد لهذا التطبيق حتى الآن. يمكن تسجيل المورد يدويًا فقط؛ لا توجد مزامنة أو أوامر شراء آلية.",
  },
  temu: {
    code: "temu",
    nameAr: "Temu",
    readiness: "pending_approval",
    supportedCapabilities: [],
    explanationAr: "لا يوجد اتصال رسمي معتمد لهذا التطبيق حتى الآن. يمكن تسجيل المورد يدويًا فقط؛ لا توجد مزامنة أو أوامر شراء آلية.",
  },
};

export class ProviderCapabilityUnavailableError extends Error {
  constructor(readonly provider: DropshippingProviderCode, readonly capability: DropshippingCapability) {
    super(`Provider capability is not enabled: ${provider}/${capability}`);
    this.name = "ProviderCapabilityUnavailableError";
  }
}

export function hasProviderCapability(
  provider: DropshippingProviderCode,
  capability: DropshippingCapability,
) {
  return dropshippingProviders[provider].supportedCapabilities.includes(capability);
}

export function providerStatusLabel(readiness: ProviderReadiness) {
  switch (readiness) {
    case "pending_credentials": return "بانتظار بيانات الربط";
    case "pending_approval": return "بانتظار اعتماد المنصة";
    case "unsupported_current_api": return "الواجهة الرسمية المتاحة مهجورة";
  }
}
