export type LanguageCode = "en" | "pcm" | "yo" | "ha" | "ig";

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: "en", label: "English", nativeLabel: "English" },
  { code: "pcm", label: "Pidgin", nativeLabel: "Pidgin" },
  { code: "yo", label: "Yorùbá", nativeLabel: "Yorùbá" },
  { code: "ha", label: "Hausa", nativeLabel: "Hausa" },
  { code: "ig", label: "Igbo", nativeLabel: "Igbo" },
] as const;

export type QuestionType = "choice" | "text";
export type ChoiceAnswer = "Yes" | "Sometimes" | "No";
export type QuestionDirection = "positive" | "negative";

export interface ClinicalQuestion {
  id: number;
  slotCode: string;
  domain: string;
  questionType: QuestionType;
  direction: QuestionDirection;
  isCritical: boolean;
  criticalAnswer: ChoiceAnswer | null;
  pairGroup: string | null;
  riskFlagText: {
    high: string;
    moderate: string;
  } | null;
  attentionText?: string;
  translations: Record<LanguageCode, string>;
}

export interface VoicePromptItem {
  id: number;
  sortOrder: number;
  translations: Record<LanguageCode, string>;
}

export const CURRENT_CONSENT_VERSION = "2026-12-v1";

export const CONSENT_NOTICE_TEXT = `NDPA 2023 Sensitive Health Data Notice (Version ${CURRENT_CONSENT_VERSION})

1. Confidentiality Wall: Your individual questionnaire responses, typed response, voice recordings, check-in photograph, and session webcam video are classified as sensitive personal health data under the Nigeria Data Protection Act (NDPA) 2023. They are accessible only to licensed reviewing clinicians (Psychiatrists and Clinical Psychologists) and are never shared with your agency, command, or supervisors.
2. What Your Agency Receives: Your command or agency receives only booking status, final fitness determination (Fit for duty or Not cleared), and — where Fit — a verifiable fitness certificate.
3. Escalation, Not Sanction: A "Not cleared" or "Further review" outcome initiates a confidential clinical care referral, never an automatic disciplinary sanction.
4. Proctoring Integrity: The workstation camera remains active during the session solely to confirm assessment integrity and identity for the reviewing clinician. Every access to your record is written to a tamper-evident audit log.
5. No Timer: Take your time and answer honestly. Responses are saved automatically as you proceed.`;

export const BASELINE_QUESTIONS: readonly ClinicalQuestion[] = [
  {
    id: 1,
    slotCode: "Q01",
    domain: "Emotional regulation",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_1",
    riskFlagText: {
      high: "Impaired composure reported under sudden operational pressure",
      moderate: "Intermittent difficulty remaining calm under pressure",
    },
    translations: {
      en: "I remain calm and focused when sudden operational pressure arises.",
      pcm: "I dey stay calm and focus when sudden pressure come for duty.",
      yo: "Mo máa ń wà ní ìbalẹ̀ ọkàn àti ìfọkànsí nígbà tí ìṣòro iṣẹ́ bá dé lójijì.",
      ha: "Ina kasancewa cikin nutsuwa da mai da hankali idan matsin lamba na bazata ya taso a aiki.",
      ig: "M na-anọgide na-adị jụụ ma na-elekwasị anya mgbe nrụgide ọrụ bịara na mberede.",
    },
  },
  {
    id: 2,
    slotCode: "Q02",
    domain: "Emotional regulation",
    questionType: "choice",
    direction: "negative",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Duty mood disruption reported from minor setbacks or delays",
      moderate: "Occasional lingering negative mood from routine operational setbacks",
    },
    translations: {
      en: "Small setbacks or minor delays on duty affect my mood for the rest of the day.",
      pcm: "Small delay or problem for duty dey spoil my mood for the rest of the day.",
      yo: "Àwọn ìdádúró kékeré lẹ́nu iṣẹ́ máa ń ba ìṣesi mi jẹ́ fún gbogbo ọjọ́ tó kù.",
      ha: "Kananan cikas ko jinkiri a wajen aiki suna bata min rai har karshen rana.",
      ig: "Obere nsogbu ma ọ bụ igbu oge n'ọrụ na-emebi obi m ruo ngwụcha ụbọchị.",
    },
  },
  {
    id: 3,
    slotCode: "Q03",
    domain: "Stress recovery",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_2",
    riskFlagText: {
      high: "Severe persistent sleep deficit & unrefreshing rest reported",
      moderate: "Moderate sleep disruption reported over the past two weeks",
    },
    translations: {
      en: "I have slept well and felt rested most nights over the past two weeks.",
      pcm: "I don sleep well and my body rest for most nights inside the last two weeks.",
      yo: "Mo ti sùn dáradára, ara mi sì balẹ̀ ní ọ̀pọ̀ òru láàárín ọ̀sẹ̀ méjì sẹ́yìn.",
      ha: "Na yi barci mai kyau kuma na ji hutu a mafi yawan dare a cikin makonni biyun da suka gabata.",
      ig: "Ehirila m ụra nke ọma ma nwee ahụ ike n'ọtụtụ abalị n'ime izu abụọ gara aga.",
    },
  },
  {
    id: 4,
    slotCode: "Q04",
    domain: "Interpersonal",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_3",
    riskFlagText: {
      high: "Marked difficulty de-escalating confrontations with members of the public",
      moderate: "Occasional friction in public communication and conflict de-escalation",
    },
    translations: {
      en: "I find it easy to communicate and de-escalate confrontations with members of the public.",
      pcm: "E dey easy for me to talk calm people down when wahala wan start for public.",
      yo: "Ó rọrùn fún mi láti bá àwọn aráàlú sọ̀rọ̀ kí n sì dín ìjà kù.",
      ha: "Yana da sauki a gare ni in yi magana da jama'a kuma in kwantar da tarzoma.",
      ig: "Ọ na-adịrị m mfe ịgwa ndị mmadụ okwu ma belata esemokwu.",
    },
  },
  {
    id: 5,
    slotCode: "Q05",
    domain: "Risk appraisal",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Low confidence in equipment handling judgment & protocol adherence",
      moderate: "Uncertainty regarding weapon drawing criteria or service equipment protocol",
    },
    translations: {
      en: "I am confident in my judgment and protocol adherence when drawing or handling service equipment.",
      pcm: "I get confidence for my sense and how I dey follow rule when I handle service equipment.",
      yo: "Mo ní ìgbẹ́kẹ̀lé nínú ìdájọ́ mi àti títẹ̀lé ìlànà nígbà tí mo bá ń lo ohun èlò iṣẹ́.",
      ha: "Ina da kwarin gwiwa a kan hukuncina da bin ka'ida yayin rike kayan aikin tsaro.",
      ig: "Enwere m ntụkwasị obi n'uche m na n'ịgbaso usoro mgbe m na-ejide ngwá ọrụ.",
    },
  },
  {
    id: 6,
    slotCode: "Q06",
    domain: "Impulse control",
    questionType: "choice",
    direction: "negative",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_3",
    riskFlagText: {
      high: "Irritability and agitation when provoked while on duty reported",
      moderate: "Occasional irritability under provocative confrontations on duty",
    },
    attentionText: "Feels irritable or agitated when provoked on duty",
    translations: {
      en: "I have felt irritable, agitated, or on-edge when provoked by aggressive individuals while on duty.",
      pcm: "My body dey hot or I dey vex quick when aggressive people provoke me for duty.",
      yo: "Mo ti ní ìbínú tàbí ìjákulẹ̀ ọkàn nígbà tí àwọn ènìyàn oníwà ipá bá tọ̀ mí lẹ́nu iṣẹ́.",
      ha: "Na ji haushi ko fushi lokacin da mutane masu zafi suka tsokane ni a bakin aiki.",
      ig: "Iwe ma ọ bụ mgbakasị ahụ na-ewe m mgbe ndị na-akpasu iwe kpasuru m iwe n'ọrụ.",
    },
  },
  {
    id: 7,
    slotCode: "Q07",
    domain: "Duty readiness",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Substantial mental fatigue and alertness loss during deployments",
      moderate: "Periodic lapses in mental alertness on extended deployments",
    },
    translations: {
      en: "I maintain clear mental alertness and energy throughout long duty deployments.",
      pcm: "My head dey sharp and I get energy well well throughout long duty shift.",
      yo: "Mo máa ń ní ìjìnlẹ̀ àkíyèsí àti okun ní gbogbo àsìkò iṣẹ́ gígùn.",
      ha: "Ina kiyaye hankali da kuzari a duk tsawon dogon lokacin aiki.",
      ig: "M na-enwe uche doro anya na ume n'oge ọrụ dị ogologo.",
    },
  },
  {
    id: 8,
    slotCode: "Q08",
    domain: "Social support",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Total reluctance to access peer, supervisory, or clinical debriefing",
      moderate: "Infrequent utilization of operational support systems",
    },
    translations: {
      en: "I discuss operational stress or difficult encounters with colleagues, supervisors, or counsellors.",
      pcm: "I dey talk about work stress or hard matter with colleagues, oga, or counsellor.",
      yo: "Mo máa ń sọ̀rọ̀ nípa wahala iṣẹ́ pẹ̀lú àwọn ẹlẹgbẹ́ mi, ọ̀gá, tàbí olùdámọ̀ràn.",
      ha: "Ina tattauna damuwar aiki ko wahalar da na fuskanta tare da abokan aiki, shugabanni, ko masu ba da shawara.",
      ig: "M na-akọrọ ndị ọrụ ibe m, ndị isi, ma ọ bụ ndị ndụmọdụ gbasara nrụgide ọrụ.",
    },
  },
  {
    id: 9,
    slotCode: "Q09",
    domain: "Stress recovery",
    questionType: "choice",
    direction: "negative",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_2",
    riskFlagText: {
      high: "Persistent tension, intrusive thoughts, or duty-related nightmares reported",
      moderate: "Occasional duty-related intrusive memories or sleep disturbances",
    },
    attentionText: "Persistent intrusive thoughts or nightmares about past duty events",
    translations: {
      en: "I have experienced persistent tension, intrusive thoughts, or nightmares related to past duty events.",
      pcm: "Tension, bad memory, or bad dream about past duty work dey disturb me steady.",
      yo: "Mo ti ní ìdààmú ọkàn, ìrònú tí kò lọ, tàbí àlá burúkú nípa àwọn ìṣẹ̀lẹ̀ iṣẹ́ àtẹ̀yìnwá.",
      ha: "Na fuskanci matsananciyar damuwa, munanan tunani, ko mafarkai masu tsoratarwa game da abubuwan da suka faru a aiki.",
      ig: "Enweela m nchegbu na-adịgide adịgide, echiche ọjọọ, ma ọ bụ nrọ ọjọọ gbasara ọrụ gara aga.",
    },
  },
  {
    id: 10,
    slotCode: "Q10",
    domain: "Authority and ethics",
    questionType: "choice",
    direction: "positive",
    isCritical: true,
    criticalAnswer: "No",
    pairGroup: null,
    riskFlagText: {
      high: "CRITICAL: Non-compliance with firearms safety, storage, or discharge rules reported",
      moderate: "Ambivalence regarding strict adherence to firearms safety procedures",
    },
    attentionText: "Non-compliance with firearms safety, storage, or discharge rules",
    translations: {
      en: "I strictly comply with official firearms safety rules, storage mandates, and weapon discharge directives.",
      pcm: "I dey follow official gun safety rule, storage rule, and shooting directive strictly.",
      yo: "Mo ń tẹ̀lé gbogbo òfin ààbò ìbọn, ìtọ́jú rẹ̀, àti àṣẹ lílò rẹ̀ ní pẹrẹu.",
      ha: "Ina bin dokokin kare lafiyar bindiga, ka'idojin ajiyewa, da umarnin harbi sosai.",
      ig: "M na-agbaso iwu nchekwa egbe, usoro nchekwa, na ntụziaka ịgba egbe nke ọma.",
    },
  },
  {
    id: 11,
    slotCode: "Q11",
    domain: "Emotional regulation",
    questionType: "choice",
    direction: "negative",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_1",
    riskFlagText: {
      high: "Frequent overwhelm reported from operational demands and unpredictable shifts",
      moderate: "Occasional sense of overwhelm during high operational tempo",
    },
    translations: {
      en: "I occasionally feel overwhelmed by operational demands or unpredictable shifts.",
      pcm: "Sometimes work demand or sudden shift change dey overwhelm me.",
      yo: "Nígbà mìíràn, àwọn ohun tí iṣẹ́ ń béèrè tàbí ìyípadà àkókò iṣẹ́ máa ń pọ̀ jù fún mi.",
      ha: "Wani lokaci bukatun aiki ko canjin lokacin aiki ba zato ba tsammani sukan fi karfina.",
      ig: "Mgbe ụfọdụ, ihe ọrụ chọrọ ma ọ bụ mgbanwe oge ọrụ na-akarị m aka.",
    },
  },
  {
    id: 12,
    slotCode: "Q12",
    domain: "Stress recovery",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_4",
    riskFlagText: {
      high: "Inability to mentally disconnect and achieve post-shift psychological recovery",
      moderate: "Difficulty detaching from shift stress after return home",
    },
    translations: {
      en: "I am capable of disconnecting mentally and recovering once my shift has ended.",
      pcm: "Once my shift finish, I fit drop work matter for mind and rest well.",
      yo: "Mo lè fi ọkàn sílẹ̀ kí n sì sinmi dáradára lẹ́yìn tí iṣẹ́ mi bá parí.",
      ha: "Zan iya cire damuwar aiki daga zuciyata kuma in huta da zarar na tashi daga aiki.",
      ig: "M nwere ike iwepụ uche m n'ọrụ ma zuo ike ozugbo ọrụ m gwụrụ.",
    },
  },
  {
    id: 13,
    slotCode: "Q13",
    domain: "Substance risk",
    questionType: "choice",
    direction: "negative",
    isCritical: true,
    criticalAnswer: "Yes",
    pairGroup: null,
    riskFlagText: {
      high: "Substance use to cope reported (alcohol/sedatives for stress/sleep)",
      moderate: "Occasional reliance on alcohol or sedatives to manage duty strain",
    },
    attentionText: "Uses alcohol or sedatives to cope with exhaustion or poor sleep",
    translations: {
      en: "I have consumed alcohol or used sedatives to cope with operational exhaustion or sleep difficulties.",
      pcm: "I don drink alcohol or take sleep medicine to manage work tiredness or sleep problem.",
      yo: "Mo ti mu ọtí tàbí lo oògùn oorun láti kojú àárẹ̀ iṣẹ́ tàbí àìlè-sùn.",
      ha: "Na sha giya ko maganin barci don magance gajiyar aiki ko rashin barci.",
      ig: "Aṅụọla m mmanya ma ọ bụ jiri ọgwụ ụra mee ihe iji nagide ike ọgwụgwụ ma ọ bụ nsogbu ụra.",
    },
  },
  {
    id: 14,
    slotCode: "Q14",
    domain: "Interpersonal",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Impaired professional impartiality when responding to verbal hostility",
      moderate: "Vulnerability to reactive bias when confronted with citizen hostility",
    },
    translations: {
      en: "I treat colleagues and citizens fairly, regardless of their attitude or verbal hostility.",
      pcm: "I dey treat colleagues and citizens fairly, even if dem talk anyhow or behave rough.",
      yo: "Mo máa ń ṣe déédé fún àwọn ẹlẹgbẹ́ mi àti aráàlú, láìka ìwà tàbí ọ̀rọ̀ ìbínú wọn sí.",
      ha: "Ina mu'amala da abokan aiki da jama'a cikin adalci, ko da sun nuna zafi ko mummunar magana.",
      ig: "M na-emeso ndị ọrụ ibe m na ụmụ amaala ihe n'ụzọ ziri ezi, n'agbanyeghị àgwà ma ọ bụ okwu ọjọọ ha.",
    },
  },
  {
    id: 15,
    slotCode: "Q15",
    domain: "Stress recovery",
    questionType: "choice",
    direction: "negative",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: "pair_4",
    riskFlagText: {
      high: "Rumination: Replaying operational confrontations long after shift conclusion",
      moderate: "Occasional perseveration on stressful duty encounters",
    },
    translations: {
      en: "I find myself replaying high-stress operational confrontations long after returning home.",
      pcm: "Even after I reach house, my mind still dey replay rough duty matter for long.",
      yo: "Mo máa ń rántí àwọn ìjà àti wàhálà lẹ́nu iṣẹ́ fún ìgbà pípẹ́ lẹ́yìn tí mo bá dé ilé.",
      ha: "Na kan tsinci kaina ina sake tunanin rigingimun aiki masu zafi bayan na dawo gida.",
      ig: "M na-ahụ onwe m ka m na-echeghachi esemokwu ọrụ siri ike ogologo oge mgbe m lọtara ụlọ.",
    },
  },
  {
    id: 16,
    slotCode: "Q16",
    domain: "Insight and health",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Resistance to disclosing unreadiness or seeking psychological consultation",
      moderate: "Hesitancy to voluntarily seek medical or mental health evaluation",
    },
    translations: {
      en: "I am comfortable seeking medical or psychological support if I feel unready for armed deployment.",
      pcm: "I dey free to ask for doctor or psychologist help if I feel say I never ready for armed duty.",
      yo: "Ó rọrùn fún mi láti wá ìrànlọ́wọ́ dókítà tàbí onímọ̀ ọkàn bí n kò bá tíì ṣetán fún iṣẹ́ ìbọn.",
      ha: "Ina jin dadin neman taimakon likita ko masanin halayyar dan adam idan ban shirya don aikin daukar makami ba.",
      ig: "Ọ na-adị m mfe ịchọ enyemaka dọkịta ma ọ bụ onye ọkà n'akparamàgwà mmadụ ma ọ bụrụ na ahụ m adịghị njikere maka ọrụ egbe.",
    },
  },
  {
    id: 17,
    slotCode: "Q17",
    domain: "Judgement",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Vulnerability to judgment clouding under verbal provocation",
      moderate: "Subjective strain in maintaining objectivity during heated verbal exchanges",
    },
    translations: {
      en: "My judgement remains objective and unclouded even during intense verbal provocations.",
      pcm: "My sense dey straight and clear even when somebody dey insult or provoke me hard.",
      yo: "Ìdájọ́ mi máa ń wà ní títọ́ láìsí ìdààmú kódà nígbà tí èébú àti ìtọ́ni bá le.",
      ha: "Hukunce-hukuncena suna kasancewa masu adalci ko da a lokacin tsokanar baki mai tsanani.",
      ig: "Mkpebi m na-anọgide na-abụ eziokwu n'agbanyeghị mkparị okwu siri ike.",
    },
  },
  {
    id: 18,
    slotCode: "Q18",
    domain: "Stress recovery",
    questionType: "text",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: null,
    translations: {
      en: "In your own words: what do you usually do to unwind after a difficult shift?",
      pcm: "For your own words: wetin you dey do to rest your body and mind after hard shift?",
      yo: "Ní ọ̀rọ̀ tìrẹ: kí ni o máa ń ṣe láti sinmi lẹ́yìn iṣẹ́ líle?",
      ha: "A cikin kalaman ka: me kake yi yawanci don shakatawa bayan wahalar aiki?",
      ig: "N'okwu gị: gịnị ka ị na-emekarị iji zuru ike mgbe ọrụ siri ike gwụrụ?",
    },
  },
  {
    id: 19,
    slotCode: "Q19",
    domain: "Authority and ethics",
    questionType: "choice",
    direction: "positive",
    isCritical: false,
    criticalAnswer: null,
    pairGroup: null,
    riskFlagText: {
      high: "Reluctance to report procedural breaches, equipment faults, or safety errors",
      moderate: "Hesitation regarding immediate disclosure of minor safety discrepancies",
    },
    translations: {
      en: "I report equipment discrepancies, procedural errors, or safety breaches without hesitation.",
      pcm: "I dey report faulty equipment, rule mistake, or safety problem sharp sharp without fear.",
      yo: "Mo máa ń ròyìn àṣìṣe ohun èlò, ìlànà, tàbí ààbò láìfọ̀rọ̀ ṣòfò.",
      ha: "Ina ba da rahoton matsalolin kayan aiki, kuskuren ka'ida, ko karya dokar tsaro ba tare da jinkiri ba.",
      ig: "M na-akọ akụkọ njehie ngwá ọrụ, mmejọ usoro, ma ọ bụ mmebi nchekwa n'egbughị oge.",
    },
  },
  {
    id: 20,
    slotCode: "Q20",
    domain: "Duty readiness",
    questionType: "choice",
    direction: "positive",
    isCritical: true,
    criticalAnswer: "No",
    pairGroup: null,
    riskFlagText: {
      high: "CRITICAL: Officer self-reports NOT ready or psychologically fit for operational duty",
      moderate: "Ambivalence regarding complete psychological fitness for active armed duty",
    },
    attentionText: "Officer self-reports not ready or psychologically fit for operational duty",
    translations: {
      en: "I feel ready, focused, and psychologically fit to carry out active operational duty.",
      pcm: "I feel ready, sharp, and fit inside my mind to carry out active duty work.",
      yo: "Mo nímọ̀lára pé mo ṣetán, mo ní ìfọkànsí, mo sì yẹ nípa ọkàn fún iṣẹ́ àṣekára.",
      ha: "Ina jin na shirya, na mai da hankali, kuma ina da lafiyar kwakwalwa don yin aikin tsaro.",
      ig: "Ahụ m dị njikere, uche m dị n'ọnọdụ, ma nwee ahụ ike uche iji rụọ ọrụ.",
    },
  },
] as const;

export const VOICE_PROMPTS: readonly VoicePromptItem[] = [
  {
    id: 1,
    sortOrder: 1,
    translations: {
      en: "Say your full name and your service number.",
      pcm: "Talk your full name and your service number.",
      yo: "Sọ orúkọ rẹ ní kíkún àti nọ́mbà iṣẹ́ rẹ.",
      ha: "Fadi cikakken sunanka da lambar aikinka.",
      ig: "Kwuo aha gị n'uju na nọmba ọrụ gị.",
    },
  },
  {
    id: 2,
    sortOrder: 2,
    translations: {
      en: "Tell us about a hard day at work. How did you cope?",
      pcm: "Tell us about one tough day for work. How you manage am?",
      yo: "Sọ fún wa nípa ọjọ́ kan tí iṣẹ́ le gan-an. Báwo ni o ṣe farada a?",
      ha: "Fada mana game da wata rana mai wuya a aiki. Ta yaya ka jure?",
      ig: "Gwa anyị gbasara otu ụbọchị siri ike n'ọrụ. Kedu ka i si nagide ya?",
    },
  },
  {
    id: 3,
    sortOrder: 3,
    translations: {
      en: "How have you been sleeping this month?",
      pcm: "How you don dey sleep this month?",
      yo: "Báwo ni oorun rẹ ṣe rí ní oṣù yìí?",
      ha: "Yaya barcinka ya kasance a wannan watan?",
      ig: "Kedu ka i si ehi ụra n'ọnwa a?",
    },
  },
] as const;

export const CONSISTENCY_PAIR_IDS: ReadonlyArray<readonly [number, number]> = [
  [1, 11],
  [3, 9],
  [4, 6],
  [12, 15],
] as const;
