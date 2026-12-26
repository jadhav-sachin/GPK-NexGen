import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { language, type Language } from '@nivaran/contracts'

const en = {
  language: 'Language',
  title: 'Citizen grievance portal',
  intro: 'Learn how local concerns are reported, reviewed and resolved.',
  notice: 'Demonstration only',
  privacy: 'Department actions are simulated. This portal does not send reports to government offices. Use sample information only.',
  connection: 'Portal connection',
  live: 'Connected', ready: 'Connected', pending: 'Checking connection…',
  unavailable: 'Unable to connect. Try again.', offline: 'You’re offline. Reconnect to try again.',
  retry: 'Check again', reference: 'Support reference',
  guide: 'How it works',
  submit: 'Report an issue',
  submitInfo: 'Describe what happened and where. Review the details and correct any speech transcript before confirming.',
  review: 'Follow the review',
  reviewInfo: 'Each report keeps its own reference. Sensitive reports and those requiring identity protection go to a human reviewer.',
  resolve: 'Review the outcome',
  resolveInfo: 'Confirm a resolution or dispute it to reopen the report. Confirming the original report is a separate step.',
}
const hi: typeof en = {
  language: 'भाषा',
  title: 'नागरिक शिकायत पोर्टल',
  intro: 'जानें कि स्थानीय समस्याओं की शिकायत कैसे दर्ज होती है, उसकी समीक्षा कैसे होती है और समाधान कैसे मिलता है।',
  notice: 'केवल प्रदर्शन के लिए',
  privacy: 'विभागीय कार्रवाई का केवल उदाहरण दिखाया जाता है। शिकायतें सरकारी कार्यालयों को नहीं भेजी जातीं। केवल काल्पनिक जानकारी दें।',
  connection: 'पोर्टल से कनेक्शन',
  live: 'जुड़ा हुआ है', ready: 'जुड़ा हुआ है', pending: 'कनेक्शन की जाँच हो रही है…',
  unavailable: 'कनेक्शन नहीं हो पाया। फिर कोशिश करें।', offline: 'आप ऑफ़लाइन हैं। इंटरनेट से फिर जुड़ें।',
  retry: 'फिर जाँचें', reference: 'सहायता संदर्भ',
  guide: 'यह कैसे काम करता है',
  submit: 'समस्या दर्ज करें',
  submitInfo: 'बताएँ कि क्या हुआ और कहाँ हुआ। पुष्टि करने से पहले विवरण जाँचें और बोलकर दर्ज किए गए पाठ में ज़रूरी सुधार करें।',
  review: 'समीक्षा पर नज़र रखें',
  reviewInfo: 'हर शिकायत की अलग संदर्भ संख्या होती है। संवेदनशील शिकायतों और पहचान गोपनीय रखने वाले मामलों की समीक्षा अधिकारी करते हैं।',
  resolve: 'समाधान की समीक्षा करें',
  resolveInfo: 'समाधान की पुष्टि करें या आपत्ति दर्ज करके शिकायत फिर खोलें। मूल शिकायत की पुष्टि एक अलग चरण है।',
}
const mr: typeof en = {
  language: 'भाषा',
  title: 'नागरिक तक्रार पोर्टल',
  intro: 'स्थानिक समस्यांची तक्रार कशी नोंदवली जाते, तिचा आढावा कसा घेतला जातो आणि निराकरण कसे होते हे जाणून घ्या.',
  notice: 'केवळ प्रात्यक्षिकासाठी',
  privacy: 'विभागीय कारवाईचे केवळ उदाहरण दाखवले जाते. तक्रारी सरकारी कार्यालयांना पाठवल्या जात नाहीत. केवळ काल्पनिक माहिती वापरा.',
  connection: 'पोर्टलशी संपर्क',
  live: 'संपर्क झाला', ready: 'संपर्क झाला', pending: 'संपर्क तपासत आहोत…',
  unavailable: 'संपर्क होऊ शकला नाही. पुन्हा प्रयत्न करा.', offline: 'तुम्ही ऑफलाइन आहात. पुन्हा इंटरनेटशी जोडा.',
  retry: 'पुन्हा तपासा', reference: 'मदतीसाठी संदर्भ',
  guide: 'प्रक्रिया कशी चालते',
  submit: 'समस्या नोंदवा',
  submitInfo: 'काय घडले आणि कुठे ते सांगा. पुष्टी करण्यापूर्वी तपशील तपासा आणि बोलून नोंदवलेला मजकूर दुरुस्त करा.',
  review: 'तक्रारीचा मागोवा घ्या',
  reviewInfo: 'प्रत्येक तक्रारीचा स्वतंत्र संदर्भ क्रमांक असतो. संवेदनशील आणि ओळख गोपनीय ठेवण्याची गरज असलेल्या तक्रारींचा आढावा अधिकारी घेतात.',
  resolve: 'निराकरण तपासा',
  resolveInfo: 'निराकरणाची पुष्टी करा किंवा आक्षेप नोंदवून तक्रार पुन्हा उघडा. मूळ तक्रारीची पुष्टी हा स्वतंत्र टप्पा आहे.',
}

export const dictionaries = { en, hi, mr } satisfies Record<Language, typeof en>
export const labels = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' } satisfies Record<Language, string>
const key = 'nivaran.language'
export function initialLanguage(): Language {
  try {
    return language.safeParse(localStorage.getItem(key)).data ?? 'en'
  } catch { return 'en' }
}

export async function initLocale() {
  const lng = initialLanguage()
  document.documentElement.lang = lng
  i18n.on('languageChanged', value => {
    document.documentElement.lang = value
    try { localStorage.setItem(key, value) } catch { /* Storage may be unavailable. */ }
  })
  await i18n.use(initReactI18next).init({
    resources: { en: { translation: en }, hi: { translation: hi }, mr: { translation: mr } },
    lng, supportedLngs: language.options, fallbackLng: false, interpolation: { escapeValue: false },
  })
}
