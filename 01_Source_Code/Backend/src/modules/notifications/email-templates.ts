import type { Language } from '@nivaran/contracts'

export type EmailEventKind =
  | 'grievance.submitted'
  | 'grievance.assigned'
  | 'grievance.inProgress'
  | 'grievance.clarification'
  | 'grievance.reassigned'
  | 'grievance.deadlineChanged'
  | 'grievance.escalated'
  | 'grievance.resolved'
  | 'grievance.reminder'
  | 'grievance.reopened'
  | 'grievance.closed'
  | 'grievance.review'
  | 'incident.collectiveFeedback'

export type EmailTemplateInput = {
  readonly event: EmailEventKind
  readonly locale?: Language | string | undefined
  readonly webOrigin: string
  readonly recipientFirstName?: string | null | undefined
  readonly reference: string
  readonly grievanceId?: string | undefined
  readonly incidentId?: string | undefined
  readonly departmentName?: string | null | undefined
  readonly statusLabel?: string | null | undefined
  readonly dateLabel?: string | null | undefined
  readonly dueDateLabel?: string | null | undefined
  readonly summaryText?: string | null | undefined
  readonly actionPath: string
  readonly sensitive?: boolean | undefined
  readonly identityHiding?: boolean | undefined
  readonly simulated?: boolean | undefined
  readonly collectiveStats?: {
    readonly respondents: number
    readonly failed: number
    readonly failureRatePct: number
    readonly reviewLevel: string
  } | undefined
}

export type RenderedEmail = {
  readonly subject: string
  readonly html: string
  readonly text: string
  readonly actionUrl: string
  readonly privacyRedacted: boolean
}

type CopyPack = {
  readonly greeting: (name: string) => string
  readonly subject: Record<EmailEventKind, (ref: string, sensitive: boolean) => string>
  readonly heading: Record<EmailEventKind, (sensitive: boolean) => string>
  readonly body: Record<EmailEventKind, (sensitive: boolean) => string>
  readonly cta: Record<EmailEventKind, string>
  readonly refLabel: string
  readonly deptLabel: string
  readonly statusLabel: string
  readonly dateLabel: string
  readonly dueLabel: string
  readonly statsLabel: string
  readonly footerDemo: string
  readonly footerStandard: string
}

const COPY: Readonly<Record<Language, CopyPack>> = {
  en: {
    greeting: name => (name ? `Dear ${name},` : 'Hello,'),
    subject: {
      'grievance.submitted': (ref, s) => (s ? `Grievance ${ref} received` : `Grievance ${ref} submitted`),
      'grievance.assigned': (ref, s) => (s ? `Update on grievance ${ref}` : `Grievance ${ref} assigned to department`),
      'grievance.inProgress': (ref, s) => (s ? `Update on grievance ${ref}` : `Work started on grievance ${ref}`),
      'grievance.clarification': (ref) => `Action required for grievance ${ref}`,
      'grievance.reassigned': (ref, s) => (s ? `Update on grievance ${ref}` : `Grievance ${ref} reassigned`),
      'grievance.deadlineChanged': (ref) => `Updated timeline for grievance ${ref}`,
      'grievance.escalated': (ref) => `Grievance ${ref} escalated for review`,
      'grievance.resolved': (ref, s) => (s ? `Action required: update on ${ref}` : `Your grievance ${ref} is ready for review`),
      'grievance.reminder': (ref) => `Reminder: please confirm resolution for ${ref}`,
      'grievance.reopened': (ref) => `Grievance ${ref} has been reopened`,
      'grievance.closed': (ref) => `Grievance ${ref} has been closed`,
      'grievance.review': (ref) => `Case ${ref} requires human review`,
      'incident.collectiveFeedback': (ref) => `Collective feedback alert for incident ${ref}`,
    },
    heading: {
      'grievance.submitted': () => 'Grievance submitted',
      'grievance.assigned': (s) => (s ? 'Case update available' : 'Department assigned'),
      'grievance.inProgress': () => 'Work in progress',
      'grievance.clarification': () => 'Additional information required',
      'grievance.reassigned': (s) => (s ? 'Case update available' : 'Department updated'),
      'grievance.deadlineChanged': () => 'Response deadline updated',
      'grievance.escalated': () => 'Grievance escalated',
      'grievance.resolved': () => 'Resolution awaiting confirmation',
      'grievance.reminder': () => 'Feedback reminder',
      'grievance.reopened': () => 'Grievance reopened',
      'grievance.closed': () => 'Grievance closed',
      'grievance.review': () => 'Human review required',
      'incident.collectiveFeedback': () => 'Incident reassessment required',
    },
    body: {
      'grievance.submitted': () => 'Your grievance has been recorded. Keep your reference ID to track updates.',
      'grievance.assigned': (s) => (s ? 'Sign in to view your confidential case status.' : 'Your grievance has been assigned to the responsible department.'),
      'grievance.inProgress': (s) => (s ? 'Sign in to view the latest confidential update.' : 'Authorized work on your grievance has started.'),
      'grievance.clarification': () => 'Please sign in to share the requested details so review can continue.',
      'grievance.reassigned': (s) => (s ? 'Sign in to view the updated status of your case.' : 'Responsibility has been updated while keeping your original reference ID.'),
      'grievance.deadlineChanged': () => 'The expected response deadline for your grievance has been updated.',
      'grievance.escalated': () => 'Your grievance has been escalated to the next responsible authority for attention.',
      'grievance.resolved': (s) => (s ? 'A case update is ready. Sign in to review securely.' : 'A resolution has been submitted. Please review it and confirm whether your issue is resolved.'),
      'grievance.reminder': () => 'Silence never counts as agreement. Please sign in to confirm or dispute the resolution.',
      'grievance.reopened': () => 'Your dispute has been recorded and the grievance has been reopened under the same reference ID.',
      'grievance.closed': () => 'Your grievance has been closed in accordance with applicable policy.',
      'grievance.review': () => 'An authorized human review is required for this grievance.',
      'incident.collectiveFeedback': () => 'Multiple distinct citizens reported incomplete or unresolved service after the latest repair.',
    },
    cta: {
      'grievance.submitted': 'Track Grievance',
      'grievance.assigned': 'Track Grievance',
      'grievance.inProgress': 'Track Grievance',
      'grievance.clarification': 'Provide Information',
      'grievance.reassigned': 'Track Grievance',
      'grievance.deadlineChanged': 'Track Grievance',
      'grievance.escalated': 'Track Grievance',
      'grievance.resolved': 'Review Resolution & Give Feedback',
      'grievance.reminder': 'Review Resolution & Give Feedback',
      'grievance.reopened': 'Track Grievance',
      'grievance.closed': 'View Grievance History',
      'grievance.review': 'Review Case',
      'incident.collectiveFeedback': 'Review Incident',
    },
    refLabel: 'Reference ID',
    deptLabel: 'Department',
    statusLabel: 'Status',
    dateLabel: 'Date',
    dueLabel: 'Expected response',
    statsLabel: 'Collective feedback',
    footerDemo: 'Nivaran OS · Demonstration workspace · Simulated department actions.',
    footerStandard: 'Regards, Nivaran OS',
  },
  hi: {
    greeting: name => (name ? `नमस्ते ${name},` : 'नमस्ते,'),
    subject: {
      'grievance.submitted': (ref, s) => (s ? `शिकायत ${ref} प्राप्त हुई` : `शिकायत ${ref} दर्ज हुई`),
      'grievance.assigned': (ref) => `शिकायत ${ref} पर अपडेट`,
      'grievance.inProgress': (ref) => `शिकायत ${ref} पर कार्य शुरू हुआ`,
      'grievance.clarification': (ref) => `शिकायत ${ref} के लिए जानकारी आवश्यक`,
      'grievance.reassigned': (ref) => `शिकायत ${ref} का विभाग अपडेट हुआ`,
      'grievance.deadlineChanged': (ref) => `शिकायत ${ref} की समय-सीमा अपडेट हुई`,
      'grievance.escalated': (ref) => `शिकायत ${ref} समीक्षा हेतु आगे भेजी गई`,
      'grievance.resolved': (ref, s) => (s ? `शिकायत ${ref} पर आवश्यक कार्रवाई` : `आपकी शिकायत ${ref} समीक्षा के लिए तैयार है`),
      'grievance.reminder': (ref) => `स्मरण-पत्र: शिकायत ${ref} के समाधान की पुष्टि करें`,
      'grievance.reopened': (ref) => `शिकायत ${ref} फिर से खोली गई`,
      'grievance.closed': (ref) => `शिकायत ${ref} बंद कर दी गई`,
      'grievance.review': (ref) => `मामला ${ref} मानव समीक्षा के लिए प्रतीक्षित है`,
      'incident.collectiveFeedback': (ref) => `घटना ${ref} हेतु सामूहिक फ़ीडबैक चेतावनी`,
    },
    heading: {
      'grievance.submitted': () => 'शिकायत दर्ज की गई',
      'grievance.assigned': () => 'विभाग नियुक्त हुआ',
      'grievance.inProgress': () => 'कार्य प्रगति पर है',
      'grievance.clarification': () => 'अतिरिक्त जानकारी आवश्यक है',
      'grievance.reassigned': () => 'विभाग अद्यतन किया गया',
      'grievance.deadlineChanged': () => 'समय-सीमा अद्यतन हुई',
      'grievance.escalated': () => 'शिकायत उच्च स्तर पर भेजी गई',
      'grievance.resolved': () => 'समाधान आपकी पुष्टि के लिए तैयार है',
      'grievance.reminder': () => 'फ़ीडबैक स्मरण-पत्र',
      'grievance.reopened': () => 'शिकायत पुनः खोली गई',
      'grievance.closed': () => 'शिकायत बंद हुई',
      'grievance.review': () => 'मानव समीक्षा आवश्यक है',
      'incident.collectiveFeedback': () => 'घटना पुनर्मूल्यांकन आवश्यक',
    },
    body: {
      'grievance.submitted': () => 'आपकी शिकायत दर्ज कर ली गई है। स्थिति देखने के लिए संदर्भ आईडी संभाल कर रखें।',
      'grievance.assigned': (s) => (s ? 'गोपनीय स्थिति देखने के लिए साइन इन करें।' : 'आपकी शिकायत संबंधित विभाग को सौंप दी गई है।'),
      'grievance.inProgress': (s) => (s ? 'नवीनतम गोपनीय अपडेट देखने के लिए साइन इन करें।' : 'आपकी शिकायत पर अधिकृत कार्य प्रारंभ हो गया है।'),
      'grievance.clarification': () => 'कृपया आवश्यक विवरण साझा करने के लिए साइन इन करें।',
      'grievance.reassigned': (s) => (s ? 'अपडेट की गई स्थिति देखने के लिए साइन इन करें।' : 'मूल संदर्भ आईडी वही रखते हुए ज़िम्मेदारी अपडेट की गई है।'),
      'grievance.deadlineChanged': () => 'आपकी शिकायत की अपेक्षित समय-सीमा अपडेट की गई है।',
      'grievance.escalated': () => 'आपकी शिकायत अगले जिम्मेदार अधिकारी को भेज दी गई है।',
      'grievance.resolved': (s) => (s ? 'एक अपडेट तैयार है। सुरक्षित रूप से देखने के लिए साइन इन करें।' : 'समाधान प्रस्तुत किया गया है। कृपया समीक्षा करें और पुष्टि करें।'),
      'grievance.reminder': () => 'मौन को सहमति नहीं माना जाता। कृपया साइन इन करके समाधान की पुष्टि या विवाद दर्ज करें।',
      'grievance.reopened': () => 'आपका विवाद दर्ज कर लिया गया है और शिकायत उसी संदर्भ आईडी के तहत पुनः खोली गई है।',
      'grievance.closed': () => 'लागू नीति के अनुसार आपकी शिकायत बंद कर दी गई है।',
      'grievance.review': () => 'इस शिकायत के लिए अधिकृत मानव समीक्षा आवश्यक है।',
      'incident.collectiveFeedback': () => 'कई नागरिकों ने नवीनतम मरम्मत के बाद अधूरी या अनसुलझी सेवा की सूचना दी है।',
    },
    cta: {
      'grievance.submitted': 'शिकायत ट्रैक करें',
      'grievance.assigned': 'शिकायत ट्रैक करें',
      'grievance.inProgress': 'शिकायत ट्रैक करें',
      'grievance.clarification': 'जानकारी प्रदान करें',
      'grievance.reassigned': 'शिकायत ट्रैक करें',
      'grievance.deadlineChanged': 'शिकायत ट्रैक करें',
      'grievance.escalated': 'शिकायत ट्रैक करें',
      'grievance.resolved': 'समाधान देखें और फ़ीडबैक दें',
      'grievance.reminder': 'समाधान देखें और फ़ीडबैक दें',
      'grievance.reopened': 'शिकायत ट्रैक करें',
      'grievance.closed': 'इतिहास देखें',
      'grievance.review': 'मामले की समीक्षा करें',
      'incident.collectiveFeedback': 'घटना की समीक्षा करें',
    },
    refLabel: 'संदर्भ आईडी',
    deptLabel: 'विभाग',
    statusLabel: 'स्थिति',
    dateLabel: 'तिथि',
    dueLabel: 'अपेक्षित उत्तर',
    statsLabel: 'सामूहिक फ़ीडबैक',
    footerDemo: 'Nivaran OS · प्रदर्शन कार्यस्थल · सिमुलेटेड विभागीय कार्रवाइयाँ।',
    footerStandard: 'सादर, Nivaran OS',
  },
  mr: {
    greeting: name => (name ? `नमस्कार ${name},` : 'नमस्कार,'),
    subject: {
      'grievance.submitted': (ref, s) => (s ? `तक्रार ${ref} प्राप्त झाली` : `तक्रार ${ref} नोंदवली गेली`),
      'grievance.assigned': (ref) => `तक्रार ${ref} वर अद्यतन`,
      'grievance.inProgress': (ref) => `तक्रार ${ref} वर काम सुरू झाले`,
      'grievance.clarification': (ref) => `तक्रार ${ref} साठी माहिती आवश्यक`,
      'grievance.reassigned': (ref) => `तक्रार ${ref} चा विभाग अद्यतनित`,
      'grievance.deadlineChanged': (ref) => `तक्रार ${ref} ची मुदत अद्यतनित`,
      'grievance.escalated': (ref) => `तक्रार ${ref} उच्च स्तरावर पाठवली`,
      'grievance.resolved': (ref, s) => (s ? `तक्रार ${ref} वर आवश्यक कृती` : `तुमची तक्रार ${ref} आढाव्यासाठी तयार आहे`),
      'grievance.reminder': (ref) => `स्मरणपत्र: तक्रार ${ref} निवारणाची पुष्टी करा`,
      'grievance.reopened': (ref) => `तक्रार ${ref} पुन्हा उघडली गेली`,
      'grievance.closed': (ref) => `तक्रार ${ref} बंद केली गेली`,
      'grievance.review': (ref) => `प्रकरण ${ref} मानवी आढाव्यासाठी प्रलंबित`,
      'incident.collectiveFeedback': (ref) => `घटना ${ref} साठी सामूहिक अभिप्राय सूचना`,
    },
    heading: {
      'grievance.submitted': () => 'तक्रार नोंदवली गेली',
      'grievance.assigned': () => 'विभाग नियुक्त झाला',
      'grievance.inProgress': () => 'काम सुरू आहे',
      'grievance.clarification': () => 'अतिरिक्त माहिती आवश्यक आहे',
      'grievance.reassigned': () => 'विभाग अद्यतनित केला',
      'grievance.deadlineChanged': () => 'मुदत अद्यतनित झाली',
      'grievance.escalated': () => 'तक्रार उच्च स्तरावर पाठवली',
      'grievance.resolved': () => 'निवारण पुष्टीसाठी प्रतीक्षित',
      'grievance.reminder': () => 'अभिप्राय स्मरणपत्र',
      'grievance.reopened': () => 'तक्रार पुन्हा उघडली',
      'grievance.closed': () => 'तक्रार बंद झाली',
      'grievance.review': () => 'मानवी आढावा आवश्यक आहे',
      'incident.collectiveFeedback': () => 'घटना पुनर्मूल्यांकन आवश्यक',
    },
    body: {
      'grievance.submitted': () => 'तुमची तक्रार नोंदवली गेली आहे. स्थिती पाहण्यासाठी संदर्भ आयडी जपून ठेवा.',
      'grievance.assigned': (s) => (s ? 'गोपनीय स्थिती पाहण्यासाठी साइन इन करा.' : 'तुमची तक्रार संबंधित विभागाकडे सोपवली गेली आहे.'),
      'grievance.inProgress': (s) => (s ? 'नवीनतम गोपनीय अद्यतन पाहण्यासाठी साइन इन करा.' : 'तुमच्या तक्रारीवर अधिकृत काम सुरू झाले आहे.'),
      'grievance.clarification': () => 'कृपया आवश्यक तपशील देण्यासाठी साइन इन करा.',
      'grievance.reassigned': (s) => (s ? 'अद्यतनित स्थिती पाहण्यासाठी साइन इन करा.' : 'मूळ संदर्भ आयडी कायम ठेवत जबाबदारी अद्यतनित केली गेली आहे.'),
      'grievance.deadlineChanged': () => 'तुमच्या तक्रारीची अपेक्षित मुदत अद्यतनित केली गेली आहे.',
      'grievance.escalated': () => 'तुमची तक्रार पुढील जबाबदार अधिकाऱ्याकडे पाठवली गेली आहे.',
      'grievance.resolved': (s) => (s ? 'एक अद्यतन तयार आहे. सुरक्षितपणे पाहण्यासाठी साइन इन करा.' : 'निवारण सादर केले गेले आहे. कृपया आढावा घ्या आणि पुष्टी करा.'),
      'grievance.reminder': () => 'मौन म्हणजे संमती नाही. कृपया साइन इन करून निवारणाची पुष्टी किंवा तक्रार करा.',
      'grievance.reopened': () => 'तुमचा वाद नोंदवला गेला असून तीच तक्रार पुन्हा उघडली गेली आहे.',
      'grievance.closed': () => 'लागू धोरणानुसार तुमची तक्रार बंद केली गेली आहे.',
      'grievance.review': () => 'या तक्रारीसाठी अधिकृत मानवी आढावा आवश्यक आहे.',
      'incident.collectiveFeedback': () => 'अनेक नागरिकांनी नवीनतम दुरुस्तीनंतर अपूर्ण किंवा प्रलंबित सेवेची नोंद केली आहे.',
    },
    cta: {
      'grievance.submitted': 'तक्रार ट्रॅक करा',
      'grievance.assigned': 'तक्रार ट्रॅक करा',
      'grievance.inProgress': 'तक्रार ट्रॅक करा',
      'grievance.clarification': 'माहिती द्या',
      'grievance.reassigned': 'तक्रार ट्रॅक करा',
      'grievance.deadlineChanged': 'तक्रार ट्रॅक करा',
      'grievance.escalated': 'तक्रार ट्रॅक करा',
      'grievance.resolved': 'निवारण पहा आणि अभिप्राय द्या',
      'grievance.reminder': 'निवारण पहा आणि अभिप्राय द्या',
      'grievance.reopened': 'तक्रार ट्रॅक करा',
      'grievance.closed': 'इतिहास पहा',
      'grievance.review': 'प्रकरणाचा आढावा घ्या',
      'incident.collectiveFeedback': 'घटनेचा आढावा घ्या',
    },
    refLabel: 'संदर्भ आयडी',
    deptLabel: 'विभाग',
    statusLabel: 'स्थिती',
    dateLabel: 'दिनांक',
    dueLabel: 'अपेक्षित प्रतिसाद',
    statsLabel: 'सामूहिक अभिप्राय',
    footerDemo: 'Nivaran OS · प्रात्यक्षिक कार्यस्थळ · सिम्युलेटेड विभागीय कृती.',
    footerStandard: 'आपला, Nivaran OS',
  },
}

export function normalizeEmailLocale(locale: string | undefined): Language {
  if (locale?.startsWith('hi')) return 'hi'
  if (locale?.startsWith('mr')) return 'mr'
  return 'en'
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function sanitizeHeaderValue(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code === 10 || code === 13) out += ' '
    else if (code >= 32 && code !== 127) out += value[i]
  }
  return out.replace(/\s+/g, ' ').trim()
}

export function buildSafeDeepLink(webOrigin: string, actionPath: string): string {
  const origin = new URL(webOrigin).origin
  const safePath = actionPath.startsWith('/') && !actionPath.startsWith('//') && !actionPath.includes('\\')
    ? actionPath
    : '/citizen'
  const resolved = new URL(safePath, origin)
  if (resolved.origin !== origin || (resolved.protocol !== 'http:' && resolved.protocol !== 'https:')) {
    return `${origin}/citizen`
  }
  return resolved.toString()
}

export function renderTransactionalEmail(input: EmailTemplateInput): RenderedEmail {
  const lang = normalizeEmailLocale(input.locale)
  const copy = COPY[lang]
  const privacyRedacted = Boolean(input.sensitive || input.identityHiding)
  const safeRef = sanitizeHeaderValue(input.reference)
  const safeName = privacyRedacted ? '' : sanitizeHeaderValue(input.recipientFirstName ?? '')
  const actionUrl = buildSafeDeepLink(input.webOrigin, input.actionPath)

  const subject = sanitizeHeaderValue(copy.subject[input.event](safeRef, privacyRedacted))
  const heading = copy.heading[input.event](privacyRedacted)
  const bodyText = copy.body[input.event](privacyRedacted)
  const ctaLabel = copy.cta[input.event]

  const details: Array<{ label: string; value: string }> = [
    { label: copy.refLabel, value: safeRef },
  ]
  if (!privacyRedacted && input.departmentName?.trim()) {
    details.push({ label: copy.deptLabel, value: sanitizeHeaderValue(input.departmentName) })
  }
  if (input.statusLabel?.trim()) {
    details.push({ label: copy.statusLabel, value: sanitizeHeaderValue(input.statusLabel) })
  }
  if (input.dateLabel?.trim()) {
    details.push({ label: copy.dateLabel, value: sanitizeHeaderValue(input.dateLabel) })
  }
  if (!privacyRedacted && input.dueDateLabel?.trim()) {
    details.push({ label: copy.dueLabel, value: sanitizeHeaderValue(input.dueDateLabel) })
  }
  if (input.collectiveStats) {
    details.push({
      label: copy.statsLabel,
      value: `${input.collectiveStats.failed}/${input.collectiveStats.respondents} (${input.collectiveStats.failureRatePct}%) · ${input.collectiveStats.reviewLevel}`,
    })
  }

  const summary = !privacyRedacted && input.summaryText?.trim() ? sanitizeHeaderValue(input.summaryText).slice(0, 500) : ''

  const textLines = [
    copy.greeting(safeName),
    '',
    heading,
    bodyText,
    ...(summary ? ['', summary] : []),
    '',
    ...details.map(d => `${d.label}: ${d.value}`),
    '',
    `${ctaLabel}: ${actionUrl}`,
    '',
    copy.footerStandard,
    ...(input.simulated ? [copy.footerDemo] : []),
  ]

  const detailRowsHtml = details
    .map(
      d =>
        `<tr><td style="padding:6px 0;color:#5b506e;font-size:13px;width:42%;">${escapeHtml(d.label)}</td><td style="padding:6px 0;color:#1e1330;font-size:13px;font-weight:600;">${escapeHtml(d.value)}</td></tr>`,
    )
    .join('')

  const html = `<!doctype html>
<html lang="${lang}">
<body style="margin:0;padding:24px;background:#f7f4fc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e1330;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6d8fb;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="padding:20px 24px;border-bottom:1px solid #f0e8fb;">
        <strong style="font-size:16px;color:#681db5;letter-spacing:-0.01em;">Nivaran OS</strong>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;color:#3d3152;">${escapeHtml(copy.greeting(safeName))}</p>
        <h1 style="margin:0 0 10px;font-size:19px;line-height:1.3;color:#1e1330;">${escapeHtml(heading)}</h1>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#4a3e5e;">${escapeHtml(bodyText)}</p>
        ${summary ? `<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#3d3152;background:#fbf9ff;border-left:3px solid #681db5;padding:10px 12px;border-radius:4px;">${escapeHtml(summary)}</p>` : ''}
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8f5fd;border:1px solid #ebe1fa;border-radius:8px;padding:10px 14px;margin:0 0 20px;">
          ${detailRowsHtml}
        </table>
        <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#681db5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:8px;">${escapeHtml(ctaLabel)}</a>
      </td>
    </tr>
    <tr>
      <td style="padding:14px 24px;background:#faf8fe;border-top:1px solid #f0e8fb;font-size:12px;color:#6e6282;">
        <div>${escapeHtml(copy.footerStandard)}</div>
        ${input.simulated ? `<div style="margin-top:4px;">${escapeHtml(copy.footerDemo)}</div>` : ''}
      </td>
    </tr>
  </table>
</body>
</html>`

  return {
    subject,
    html,
    text: textLines.join('\n'),
    actionUrl,
    privacyRedacted,
  }
}
