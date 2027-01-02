export type LocalProviderStatusKind = "connected" | "setup" | "approval" | "error" | "paused";

export type LocalProviderStatus = {
  kind: LocalProviderStatusKind;
  label: string;
};

export function getLocalSupplierStatus(id: string, state?: string): LocalProviderStatus {
  if (state === "connected") return { kind: "connected", label: "اتصال موثق" };
  if (state === "error") return { kind: "error", label: "تعذر الاتصال" };
  if (state === "paused") return { kind: "paused", label: "متوقف مؤقتًا" };
  if (state === "testing") return { kind: "setup", label: "قيد الاختبار" };
  if (state === "needs_configuration") return { kind: "setup", label: "يحتاج إعدادًا" };
  if (id === "taager" || id === "angazny" || id === "msweq") {
    return state === "access_required"
      ? { kind: "approval", label: "بانتظار اعتماد API" }
      : { kind: "setup", label: "بانتظار بيانات الربط" };
  }
  return { kind: "setup", label: "يحتاج إعدادًا" };
}
