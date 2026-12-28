export function toArabicProductName(value: string) {
  if (/[\u0600-\u06ff]/.test(value)) return value.trim().slice(0, 160);
  const terms: Record<string, string> = {
    tights: "ليغينغ", training: "تدريب", clothes: "ملابس", clothing: "ملابس",
    product: "منتج", women: "نسائية", man: "رجالي", men: "رجالي", "men's": "رجالي", "women's": "نسائي",
    summer: "صيفي", winter: "شتوي", casual: "كاجوال", elegant: "أنيق", fashion: "موضة",
    set: "طقم", pack: "مجموعة", piece: "قطعة", pieces: "قطع", for: "للـ",
    cotton: "قطن", polyester: "بوليستر", leather: "جلد", silicone: "سيليكون", metal: "معدن",
    portable: "محمول", rechargeable: "قابل للشحن", automatic: "أوتوماتيك", smart: "ذكي",
    home: "منزلي", kitchen: "مطبخ", bathroom: "حمام", office: "مكتب", car: "سيارة",
    sports: "رياضية", sport: "رياضي", fitness: "لياقة", elite: "إليت", phone: "هاتف", mobile: "هاتف",
    case: "جراب", cover: "غطاء", protective: "حماية", magnetic: "مغناطيسي",
    holder: "حامل", charger: "شاحن", charging: "شحن", tablet: "تابلت", laptop: "حاسوب محمول",
    jacket: "جاكيت", jackets: "جاكيتات", suit: "بدلة", suits: "بدلات", new: "جديد",
    item: "قطعة", shoes: "أحذية", shorts: "شورت", shirt: "قميص", pants: "بنطلون",
    bag: "حقيبة", wallet: "محفظة", watch: "ساعة", beauty: "جمال", water: "ماء",
    waterproof: "مقاوم للماء", wireless: "لاسلكي", bluetooth: "بلوتوث",
  };
  const normalized = value.trim().replace(/([0-9]+(?:[.-][0-9]+)?)/g, " $1 ");
  const words = normalized.split(/\s+/).filter(Boolean);
  const translated = words.map(word => {
    const clean = word.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, "");
    if (/^[0-9]+(?:[.-][0-9]+)?$/u.test(clean)) return clean;
    return terms[clean] ?? word;
  }).join(" ").replace(/\s+/g, " ").trim();
  return translated.slice(0, 160);
}

export function toArabicProductDescription(value: string) {
  if (!value.trim()) return "";
  const clean = value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
  if (/[\x00-\x7F]/.test(clean) && !/[\u0600-\u06FF]/.test(clean)) {
    const commonDescriptions: Record<string, string> = {
      "high quality": "منتج عالي الجودة",
      durable: "مصنوع بجودة متانة",
      portable: "تصميم محمول وسهل الاستخدام",
      "easy to use": "سهل الاستخدام",
      "best gift": "اختيار مناسب للهدايا",
      "home use": "مناسب للاستخدام المنزلي",
    };
    const lower = clean.toLowerCase();
    const matched = Object.entries(commonDescriptions).filter(([phrase]) => lower.includes(phrase)).map(([, arabic]) => arabic);
    if (matched.length) return `${matched.join(". ")}.`;
  }
  return clean.slice(0, 4000);
}
