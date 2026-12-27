import type { Language } from '@nivaran/contracts'

const en = {
  sample: 'Design review · sample records', citizen: 'Citizen', officer: 'Officer',
  cases: 'My grievances', queue: 'Department review queue', filter: 'Filter by status', all: 'All statuses',
  review: 'Awaiting human review', sent: 'Submitted', details: 'Case information',
  road: 'Uneven paving near the pedestrian crossing', light: 'Street light needs attention',
  note: 'The original report and its reference stay together throughout review.',
  empty: 'No sample records match this status.', workspace: 'Workspace', reference: 'Reference',
}
const hi: typeof en = {
  sample: 'डिज़ाइन समीक्षा · नमूना रिकॉर्ड', citizen: 'नागरिक', officer: 'अधिकारी',
  cases: 'मेरी शिकायतें', queue: 'विभागीय समीक्षा के लिए शिकायतें', filter: 'स्थिति के अनुसार छाँटें', all: 'सभी स्थितियाँ',
  review: 'अधिकारी की समीक्षा की प्रतीक्षा है', sent: 'दर्ज की गई', details: 'शिकायत की जानकारी',
  road: 'पैदल पारपथ के पास असमतल फ़र्श', light: 'सड़क की बत्ती की जाँच आवश्यक है',
  note: 'पूरी समीक्षा के दौरान मूल शिकायत और उसकी संदर्भ संख्या साथ रहती हैं।',
  empty: 'इस स्थिति का कोई नमूना रिकॉर्ड नहीं है।', workspace: 'कार्यक्षेत्र', reference: 'संदर्भ',
}
const mr: typeof en = {
  sample: 'रचना परीक्षण · नमुना नोंदी', citizen: 'नागरिक', officer: 'अधिकारी',
  cases: 'माझ्या तक्रारी', queue: 'विभागीय आढाव्यासाठी तक्रारी', filter: 'स्थितीनुसार निवडा', all: 'सर्व स्थिती',
  review: 'अधिकाऱ्याच्या आढाव्याची प्रतीक्षा आहे', sent: 'नोंदवली आहे', details: 'तक्रारीची माहिती',
  road: 'पादचारी मार्गाजवळ असमान फरसबंदी', light: 'रस्त्यावरील दिव्याची तपासणी आवश्यक आहे',
  note: 'आढावा पूर्ण होईपर्यंत मूळ तक्रार आणि तिचा संदर्भ क्रमांक एकत्र राहतात.',
  empty: 'या स्थितीची नमुना नोंद उपलब्ध नाही.', workspace: 'कार्यक्षेत्र', reference: 'संदर्भ',
}
export const reviewStrings = { en, hi, mr } satisfies Record<Language, typeof en>
