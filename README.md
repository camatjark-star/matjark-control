# متجرك | الإدارة والتجار

تطبيق مستقل لواجهات الإدارة والتجار، ويشمل عمليات Global Dropshipping الحالية.

## التشغيل المحلي

1. ثبّت Node.js 20.9 أو أحدث ونسخة Supabase CLI عند تشغيل اختبارات قاعدة البيانات.
2. انسخ '.env.example' إلى '.env.local' واستخدم مشروع Supabase اختباريًا منفصلًا.
3. نفّذ 'npm ci' ثم 'npm run dev'.
4. افحص الأنواع عبر 'npm run typecheck' والقواعد عبر 'npm run lint'.
5. اختبارات التسعير: 'npm run test:dropshipping'. اختبارات SQL: 'npm run test:database' بعد تشغيل Supabase محلي معزول.
6. بناء الإنتاج المحلي: 'npm run build'، ثم 'npm start'. لا يطبق البناء أي Migration.

## Supabase والهوية

الإعدادات تستخدم عنوان ومفتاح مشروع Supabase الاختباري. تسجيل الدخول مستقل على هذا النطاق لأن جلسة المتصفح تحفظ في ملفات ارتباط لهذا المضيف. وجود الحساب في مشروع Auth نفسه لا ينشئ SSO بين النطاقات. لا تُدخل Service Role إلا في متغير خادم خاص ولا تضعه في متغير يبدأ بـ 'NEXT_PUBLIC_'. تبقى حماية الصفحات وRLS وServer Actions كما هي في النسخة المستخرجة. ملفات 'supabase/migrations' هنا مرجع تشغيل مركزي؛ شغّلها محليًا على قاعدة معزولة فقط.

تدفق OAuth في Control يستخدم `https://control.matjark.store/auth/callback` ويتبادل الرمز قبل توجيه المستخدم. قائمة `additional_redirect_urls` في `supabase/config.toml` تقصر التحويلات على مسارات callback الدقيقة للتطبيقات الثلاثة وبيئات التطوير. إعداد Supabase Auth في لوحة المشروع المستضاف منفصل عن هذا الملف؛ راجع Site URL وRedirect URLs هناك، ولا تعتمد على Site URL كوجهة callback. مشاركة جلسة المتصفح بين المتجر وControl وDriver تتطلب تنسيق اسم/مفتاح الكوكي ونطاق `.matjark.store` وخصائصه في التطبيقات الثلاثة معًا ومراجعة أثرها الأمني؛ لا تغيّر نطاق الكوكي في هذا التطبيق منفردًا.

## خرائط وإشعارات

حمّل خرائط Google عند الحاجة، ويتطلب المفتاح العام تقييد النطاقات في Google Cloud. يبقى 'MAPS_SERVER_API_KEY' على الخادم. إشعارات Push تحتاج مفاتيح VAPID وإعدادات المتصفح المناسبة.

## النشر

اربط هذا المجلد كمشروع Vercel مستقل واضبط Root Directory عليه، مع نطاق 'control.matjark.store' وEnvironment Variables خاصة به. أضف نطاق OAuth redirect لهذا المضيف ضمن Supabase Auth. لا تستخدم ملف بيئة المشروع الأصلي. راجع 'docs/' قبل النشر.
