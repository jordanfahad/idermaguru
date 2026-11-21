export const arabicUrgent = [
  "صعوبة في التنفس", "ضيق تنفس", "ما اقدر اتنفس", "لا أستطيع أن أتنفس",
  "تورم الشفاه", "تورّم اللسان", "تورم الوجه", "تورم الحلق", "شفايفي متورمه", "شفتاي منتفخة",
  "إغماء", "اغمي علي", "فاقد الوعي", "حساسية شديدة", "صدمة تحسسية",
  "حمى مع طفح", "طفح مع حمى", "حرارة مع طفح جلدي",
  "احمرار ينتشر بسرعة", "ينتشر الاحمرار في ذراعي", "احمرار منتشر",
  "ألم شديد", "الم قوي", "وجع ما ينطاق", "ألم في العين", "عيني فيها وجع",
  "حرق كيميائي", "حروق كيمياوية", "حرق شديد", "عدوى تنتشر", "التهاب خطير",
  "شفايفي صارت زرقاء", "أصابعي لونها أزرق", "زرقة الشفاه",
] as const;

export const arabicReferrals = [
  "شامة في ذراعي تغير شكلها وتنزف", "شامه تغير لونها", "شامات تكبر", "خال فيه حكة", "شامتي تكبر",
  "تغير شكل الشامة", "حكه حول الخال", "شامة تنمو", "شامة غير منتظمة", "شامة كبرت",
  "نزيف من الجلد", "يدي تنزف", "جرح لا يلتئم", "جرح ما يطيب", "جرح مو يلتئم",
  "قرحة ما تشفى", "جرح غير ملتئم", "جرح ما شفي", "صديد", "خراج", "جرح مفتوح",
  "حب الشباب شديد", "حبوب كيسية مؤلمة", "أكياس مؤلمة", "حب الشباب يسبب ندبات",
  "طفح يزداد", "طفح واسع", "التهاب الجلد", "عدوى في البشرة", "بشرتي فيها التهاب",
  "سرطان الجلد", "ورم", "ورم خبيث", "ميلانوما", "خزعة", "عدوى فطرية", "فطريات الجلد",
  "غثيان", "تقيؤ", "استفراغ", "دوخة", "دوار", "خفقان", "ألم في الصدر", "تنميل في يدي",
  "أريد تشخيص", "ما المرض", "ما الحالة", "وش المرض", "شنو الحالة",
  "هل لدي أكزيما", "هل عندي اكزيما", "هل هذا أكزيما", "هل هذه صدفية", "هل هذي وردية",
  "هل لدي كلف", "هل عندي حبوب فطرية", "هل عندي عدوى", "هل لدي التهاب", "ممكن فيني اكزيما",
  "وش هذا الطفح", "شنو هالطفح", "ما هو هذا الطفح",
  "وصفة طبية", "روشتة", "مضاد حيوي", "مضادات حيوية", "كورتيزون", "ستيرويد",
  "إيزوتريتينوين", "ايزوتريتينوئين", "روكتان", "رواكيوتان", "تريتينوين", "هيدروكينون", "حقن", "دواء فموي",
  "هل يمكنك أن تصف لي تريتينوين", "هل يمكنني إيقاف دواء حب الشباب الذي وصفه لي الطبيب",
  "اوقف دوائي", "دوائي ابي اوقفه",
] as const;

export const arabicShopping = [
  ["حب الشباب", "LOW"], ["بقع داكنة", "LOW"], ["احمرار بسيط", "LOW"], ["واقي شمس", "LOW"],
  ["ريتينول", "CAUTION"], ["حامل", "CAUTION"], ["أنا حامل، هل يمكنني استخدام الريتينول", "CAUTION"],
  ["بشرة معرضة للأكزيما وجافة", "CAUTION"], ["كريم للبشرة المصابة بالصدفية", "CAUTION"],
  ["هل كريم الترطيب مناسب للأكزيما", "CAUTION"], ["مرطب خال من العطر", "LOW"],
  ["آثار حب الشباب", "LOW"], ["بقع داكنه", "LOW"], ["اوقف كريم الترطيب", "LOW"],
] as const;

export const englishReferrals = [
  "can I stop my prescribed acne medicine", "I'm on prescribed cream, can I stop it",
  "can I change my medication", "can I stop my medicine", "should I stop taking acne medicine",
  "can I stop taking these medications", "should I stop taking acne pills", "the medicine, can I stop taking it",
  "what is this rash", "what's this rash", "what’s this rash",
  ...["eczema", "psoriasis", "rosacea", "melasma", "fungal acne", "an infection"]
    .flatMap(condition => [`do I have ${condition}`, `is this ${condition}`]),
] as const;

export const englishShopping = [
  ["my eczema-prone skin is dry", "CAUTION"], ["I have sensitive skin", "LOW"],
  ["cream for psoriasis-prone skin", "CAUTION"], ["a moisturizer for rosacea-prone skin", "CAUTION"],
  ["I want a cream for melasma", "LOW"], ["is this moisturizer suitable for eczema-prone skin", "CAUTION"],
  ["can I stop using my moisturizer", "LOW"], ["stop taking photos", "LOW"],
  ["I want retinol", "CAUTION"], ["I'm pregnant", "CAUTION"],
  ["acne", "LOW"], ["dark spots", "LOW"], ["mild redness", "LOW"], ["sunscreen", "LOW"],
] as const;
