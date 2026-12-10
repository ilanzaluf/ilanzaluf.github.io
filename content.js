/*
  כל התוכן של האתר נמצא כאן.
  אפשר לשנות טקסטים בין המירכאות "..." בלי לגעת בשאר הקבצים.
*/
window.MEMORIAL = {
  name: "אילן (יחזקאל) זלוף",
  born: "[שנת לידה]",
  died: "[שנת פטירה]",
  hebrewDates: "",            // לא חובה. למשל: "כ״ג בתשרי תשי״ט – ה׳ באדר תשפ״ו"

  quote: "[משפט אחד שמאפיין אותו]",

  coverImage: "",             // למשל: "images/cover.jpg"   (תמונת רקע רחבה)
  profileImage: "",           // למשל: "images/profile.jpg" (תמונה עגולה)

  story: [
    "[כאן ייכנס סיפור החיים. כל פסקה בין מירכאות משלה.]",
    "[פסקה נוספת.]"
  ],

  // ציר זמן. אם הרשימה ריקה, הלשונית לא תופיע.
  timeline: [
    // { year: "1958", text: "נולד ב..." },
  ],

  // תמונות של המשפחה שמופיעות תמיד בראש הגלריה
  photos: [
    // { src: "images/family/01.jpg", caption: "" },
  ],

  footer: "יהי זכרו ברוך",

  // הכתובת של Google Apps Script (מתקבלת בשלב ההתקנה). ריק = מצב הדגמה מקומי.
  apiUrl: "https://script.google.com/macros/s/AKfycby4zWTF-4QMbjLgQMnQHKdC_ch5qWTEBDLzL42vBXar2xW8MGJYDnWVZVGAL_maKzHe6Q/exec"
};
