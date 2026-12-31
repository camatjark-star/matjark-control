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

## AliExpress Open Platform

يستخدم هذا التكامل Seller Authorization المسجل على AliExpress Open Platform، وليس Legacy OAuth. يبدأ التفويض من `https://api-sg.aliexpress.com/oauth/authorize`، ويُبدّل الرمز مرة واحدة بطلب POST موقّع إلى `https://api-sg.aliexpress.com/auth/token/create`. التحديث يستخدم `/rest/auth/token/refresh` مع ترويسة `application/x-www-form-urlencoded`; لا تُرسل `app_secret` أو `redirect_uri` ضمن الطلب. انتهاء code أو استهلاكه سابقًا يعيد خطأ AliExpress `InvalidCode`. مصدر العقد هو [توثيق AliExpress Open Platform لواجهة generateToken](https://open.aliexpress.com/doc/api.htm) و[واجهة refreshToken](https://open.aliexpress.com/doc/api.htm).

اضبط داخل بيئة Control المستقلة `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, و`ALIEXPRESS_CALLBACK_URL`. يجب أن يطابق callback المسجل في إعداد التطبيق النص الكامل `https://control.matjark.store/api/integrations/aliexpress/callback`. `ALIEXPRESS_OAUTH_AUTHORIZE_URL` و`ALIEXPRESS_OAUTH_TOKEN_URL` لهما القيم الافتراضية الرسمية أعلاه ويمكن تركهما كما هما. `ALIEXPRESS_API_BASE_URL` منفصل لطلبات كتالوج AliExpress (الافتراضي `https://api-sg.aliexpress.com/sync`). لا تضع الأسرار في متغير `NEXT_PUBLIC_*`. يمكن استخدام بيانات التطبيق المشفرة في `global_provider_credentials` بدلًا من متغيري المفتاح والسر؛ عند غياب سجل مخزن يستخدم التطبيق متغيرات بيئة Control.

رمز OAuth يحفظ مشفرًا داخل `global_supplier_accounts`. يمنع callback إعادة استخدام state/code، ويتأكد من حالة الارتباط قبل التبادل. تحديث الرموز يأخذ قفلًا ذريًا قصير الأجل في `metadata` الموجودة لمنع تدوير refresh token بالتوازي بين نسخ Control؛ لا يتطلب التغيير Migration. لا تُسجل التوكنات أو محتوى استجابة المزود.

## COD Partner

التكامل في Control فقط، ويستخدم Single Client وPassword Grant على `POST https://integrations.codpartner.com/oauth/token`. يحتاج متغيرات الخادم `CODPARTNER_CLIENT_ID`, `CODPARTNER_CLIENT_SECRET`, `CODPARTNER_USERNAME`, و`CODPARTNER_PASSWORD` الخاصة بحساب Standard client؛ لا تحفظ القيم في المتصفح أو قاعدة البيانات. Access Token يحفظ مشفرًا بخدمة `INTEGRATION_ENCRYPTION_KEY`، ويعاد طلبه باستخدام Password Grant عند انتهاء مدته؛ لا يستخدم التكامل Refresh Token أو endpoint تجديد غير موثق.

مصدر عقد API الوحيد هو [ملف COD Partner llm.md](https://integrations.codpartner.com/llm.md). المسارات المستخدمة: `POST /api/orders`, `POST /api/leads`, `PUT /api/leads/{reference}`, `DELETE /api/leads/{reference}`, `POST /api/webhooks`, `DELETE /api/webhooks/{id}`, و`GET /api/shipping/supported_areas`. يُسجل Webhook بعنوان HTTPS العام في `CODPARTNER_WEBHOOK_URL` وبـBearer token في `CODPARTNER_WEBHOOK_TOKEN`. يجب ضبطهما في بيئة النشر قبل التسجيل. لا توجد واجهة كتالوج منتجات في المصدر؛ أدخل SKU المطابق لدى COD Partner على المنتج المحلي، ولا يتم استيراد كتالوج.

الإرسال من `/admin/integrations/codpartner/orders` يدوي أو دفعات. يلزم اختيار الدولة والعملة من الإعدادات، ويجب أن تطابق مدينة الطلب حرفيًا اسم المدينة في نسخة المناطق المخزنة. لا يُرسل الطلب إن نقصت بيانات العميل/العنوان/SKU أو كانت المدينة غير مدعومة. حالة الفشل أو النتيجة غير المحسومة لا تغيّر حالة الطلب الأصلية. افحص حالة COD Partner قبل إعادة محاولة نتيجة غير محسومة لتفادي إنشاء نسخة مكررة. اختبارات التكامل تستخدم Mock ولا تتصل بحساب الإنتاج.

## خرائط وإشعارات

حمّل خرائط Google عند الحاجة، ويتطلب المفتاح العام تقييد النطاقات في Google Cloud. يبقى 'MAPS_SERVER_API_KEY' على الخادم. إشعارات Push تحتاج مفاتيح VAPID وإعدادات المتصفح المناسبة.

## النشر

اربط هذا المجلد كمشروع Vercel مستقل واضبط Root Directory عليه، مع نطاق 'control.matjark.store' وEnvironment Variables خاصة به. أضف نطاق OAuth redirect لهذا المضيف ضمن Supabase Auth. لا تستخدم ملف بيئة المشروع الأصلي. راجع 'docs/' قبل النشر.
