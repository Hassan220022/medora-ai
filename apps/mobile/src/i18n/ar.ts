import type { Resources } from "./en";

/**
 * Arabic core resources — same keys as English.
 *
 * GATED: these strings ship in the bundle but Arabic UI stays disabled
 * (ARABIC_EVALUATION_GATE=false in ./index.ts) until Arabic clinical
 * language + OCR evaluation passes (AGENTS.md / PRD §5). Do not enable
 * based on translation presence alone.
 */
export const ar: Resources = {
  app: {
    name: "Medora AI",
    tagline: "افهم سجلاتك الصحية، على جهازك.",
  },
  nav: {
    home: "الرئيسية",
    records: "السجلات",
    chat: "اسأل",
    documents: "المستندات",
    medications: "الأدوية",
    appointments: "المواعيد",
    settings: "الإعدادات",
    doctor: "الطبيب",
    patient: "المريض",
    profile: "الملف الشخصي",
  },
  onboarding: {
    welcome: "مرحبًا بك في Medora AI",
    title: "سجلاتك، مشروحة بخصوصية",
    subtitle:
      "استورد التقارير، وأكّد القيم، واحصل على شرح بلغة بسيطة على هذا الجهاز. لا يلزم إنشاء حساب.",
    chooseRole: "كيف ستستخدم Medora AI؟",
    patient: "أنا مريض",
    doctor: "أنا طبيب",
    guest: "المتابعة كضيف",
    continue: "متابعة",
    getStarted: "ابدأ الآن",
    localOnlyTitle: "محلي افتراضيًا",
    localOnlyBody:
      "تبقى سجلاتك في خزنة مشفرة على هذا الجهاز. لا يتم رفع أي شيء ما لم تفعّل الميزات المتصلة صراحةً.",
    modelTitle: "نموذج على الجهاز",
    modelBody:
      "يعمل الشرح على هذا الجهاز بعد تنزيل النموذج. إذا لم يكن النموذج متاحًا، يخبرك Medora AI بذلك بدلًا من التخمين.",
    skip: "تخطَّ الآن",
    disclaimerTitle: "مهم",
  },
  patient: {
    title: "صحتي",
    myRecords: "سجلاتي",
    addDocument: "إضافة مستند",
    scanDocument: "مسح مستند",
    uploadDocument: "رفع مستند",
    explainReport: "اشرح هذا التقرير",
    askQuestion: "اطرح سؤالًا",
    visitQuestions: "أسئلة لزيارتي",
    medications: "الأدوية",
    timeline: "الخط الزمني",
    noRecords: "لا توجد سجلات بعد",
    noRecordsBody:
      "أضف تقرير تحاليل أو خطابًا طبيًا لرؤية شرحه هنا. بيانات العرض التجريبي موسومة بوضوح بأنها اصطناعية.",
    confirmValues: "تأكيد القيم المستخرجة",
    confirmValuesBody:
      "تحقق من كل قيمة مقابل المستند الأصلي. لا يتم شرح أي شيء قبل أن تؤكده.",
    unconfirmed: "غير مؤكد",
    confirmed: "مؤكد",
    rejected: "مرفوض",
    trend: "الاتجاه",
    belowRange: "أقل من النطاق المرجعي",
    withinRange: "ضمن النطاق المرجعي",
    aboveRange: "أعلى من النطاق المرجعي",
    unknownRange: "لا يوجد نطاق مرجعي",
  },
  doctor: {
    title: "مساحة عمل الطبيب",
    workspace: "مساحة العمل",
    patients: "المرضى",
    notes: "الملاحظات",
    soapDraft: "مسودة SOAP",
    summary: "ملخص الزيارة",
    verification: "التحقق المهني",
    verificationPending: "التحقق قيد الانتظار",
    verificationRequired:
      "تتطلب ميزات الطبيب حالة مهنية موثقة في بلدك.",
    approve: "اعتماد",
    export: "تصدير",
    draftWarning:
      "تتطلب مسودات الذكاء الاصطناعي مراجعة الطبيب واعتماده قبل التصدير كسجل رسمي.",
  },
  shared: {
    save: "حفظ",
    cancel: "إلغاء",
    delete: "حذف",
    edit: "تعديل",
    retry: "إعادة المحاولة",
    back: "رجوع",
    next: "التالي",
    done: "تم",
    search: "بحث",
    loading: "جارٍ التحميل…",
    offline: "غير متصل — الميزات المحلية ما زالت تعمل",
    online: "متصل",
    settings: "الإعدادات",
    language: "اللغة",
    theme: "المظهر",
    lock: "قفل",
    unlock: "فتح القفل",
    signIn: "تسجيل الدخول",
    signOut: "تسجيل الخروج",
    guestMode: "وضع الضيف — لا يوجد حساب متصل",
    demoMode: "الوضع التجريبي",
    syntheticData: "بيانات تجريبية اصطناعية — ليست لمريض حقيقي",
    source: "المصدر",
    sources: "المصادر",
    limitations: "القيود",
    reviewRequired: "يلزم المراجعة",
    notAvailable: "غير متاح على هذا الجهاز",
    arabicComingSoon:
      "العربية مضمّنة لكنها معطلة حتى يجتاز تقييم اللغة السريرية.",
  },
  safety: {
    disclaimer:
      "يشرح Medora AI المعلومات ويساعدك على الاستعداد. لا يشخّص ولا يصف الأدوية ولا يحل محل طبيب مؤهل. إذا كنت تعتقد أنك في حالة طارئة، فاتصل بخدمات الطوارئ.",
    emergency: "إذا كان هذا قد يكون طارئًا، فاتصل بخدمات الطوارئ الآن.",
    redFlagTitle: "يرجى طلب الرعاية العاجلة",
    abstention: "لم أتمكن من تقديم إجابة موثقة من المصادر المتاحة.",
    unsafeRequest:
      "لا أستطيع التشخيص أو وصف الأدوية أو تغيير الجرعات. يرجى مناقشة هذا مع طبيب مؤهل.",
    confirmBeforeExplain:
      "أكّد القيم المستخرجة أولًا — يستخدم الشرح القيم المؤكدة فقط.",
  },
  engine: {
    unsupported: "هذا الجهاز غير مدعوم للشرح على الجهاز.",
    absent: "لم يتم تنزيل النموذج بعد.",
    downloading: "جارٍ تنزيل النموذج…",
    verifying: "جارٍ التحقق من سلامة النموذج…",
    ready: "النموذج جاهز على هذا الجهاز.",
    loading: "جارٍ تحميل النموذج…",
    running: "جارٍ الإنشاء على هذا الجهاز…",
    suspended: "النموذج متوقف مؤقتًا.",
    error: "واجه النموذج على الجهاز خطأ.",
    downloadModel: "تنزيل النموذج",
    modelUnavailable: "النموذج غير متاح",
    engineUnavailable:
      "الشرح على الجهاز غير متاح الآن. سجلاتك ما زالت آمنة على هذا الجهاز، ولم يتم استخدام أي بديل سحابي.",
  },
  errors: {
    generic: "حدث خطأ ما. يرجى المحاولة مرة أخرى.",
    offline:
      "يبدو أنك غير متصل، أو لم يتم إعداد خادم. الميزات المحلية ما زالت تعمل.",
    unauthorized: "يلزم تسجيل الدخول، أو انتهت جلستك.",
    server: "أعاد الخادم خطأ. يرجى المحاولة لاحقًا.",
    validation: "بعض المعلومات غير صالحة. يرجى التحقق والمحاولة مرة أخرى.",
    permissionDenied: "تم رفض الإذن. يمكنك تغيير هذا في إعدادات النظام.",
    importFailed: "تعذر استيراد هذا الملف.",
    unknown: "خطأ غير معروف.",
  },
};

export default ar;
