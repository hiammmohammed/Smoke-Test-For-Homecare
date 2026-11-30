# Feature Pack (إضافة للـ Smoke Suite)

فكّي الملف **فوق نفس فولدر الـ Smoke Suite** (وافقي على استبدال `playwright.config.ts` و `package.json`).
مش محتاجة `npm install` تاني.

## التشغيل
```
npm run smoke       # الـ Smoke بس (زي ما كان)
npm run features    # اختبارات الـ Features الجديدة (23 اختبار)
npm run all         # الاتنين
npx playwright test tests/features/01-contract-form.spec.ts   # ملف واحد
```

## بتغطي إيه
| الملف | الاختبارات |
|-------|-------------|
| 01-contract-form | قواعد فورم العقد: الاسم (إنجليزي، عربي، رموز، مسافات)، والكود (حروف صغيرة، رموز، مكرر)، وتاريخ النهاية قبل البداية. **بدون حفظ أي داتا** |
| 02-assign-patient-tags | تحديد يوزر بتاج واحد وحفظه وإعادة فتحه، والرجوع لـ All. **بتغيّر يوزر، فبتشتغل بس لو حطيتي `E2E_TAG_USER` في `.env`** |
| 03-patient-tags-in-patients | فورم Full Registration فيه التاجز مفعّلة، وفلتر التاج في قايمة المرضى وReset. بدون حفظ |
| 04-request-inquiry | صفحة Request Inquiry: فاضية قبل البحث، والفلتر وحده ما بيبحثش، واسم من كلمة واحدة، واسم بـ `-` و`_`، وClear، والبحث بالـ ID. بتتخطى نفسها لو الصفحة مش موجودة على البيئة |

## مهم
- اختبارات مكتوب فيها `test.fail(...)` **بتتوقع الفشل** لأنها بتوثّق Bug لقيناه من الكود (مثلاً اسم العقد بالعربي). لو اتصلح الـ Bug الاختبار هيطلع "passed unexpectedly": امسحي سطر `test.fail` وقتها.
- لـ `E2E_TAG_USER`: اكتبي في `.env` سطر جديد: `E2E_TAG_USER=اسم اليوزر زي ما بيظهر في قايمة Users`. يوزر تجريبي بيبدأ بـ "All patient tags".
- صفحة Request Inquiry والـ Selectors بتاعتها مكتوبة من Screenshot، فممكن تحتاجي تعدّلي واحد أو اتنين بعد أول تشغيل.
