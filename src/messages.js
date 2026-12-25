// Localized agent messages. No message promises refunds, discounts or free delivery.
const SLOTS = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};
export const slotLabel = (lang, slot) => (SLOTS[lang] || SLOTS.en)[slot] || slot;

const T = {
  en: {
    initial_reattempt: 'Hi, your parcel delivery failed. Please tell me a new day and time slot: morning, afternoon or evening. Available today to 3 days ahead, not Sunday. Reply STOP to opt out.',
    initial_address: 'Hi, the delivery address is incomplete. Please send the house or flat number, a landmark and the 6-digit pincode. Reply STOP to opt out.',
    initial_cod: 'Hi, your parcel delivery failed. You can pay online instead, or choose a new delivery time. Reply STOP to opt out.',
    initial_refused: 'Hi, your parcel delivery failed. Do you want another delivery attempt or a return? Reply STOP to opt out.',
    confirm_reattempt: 'Please confirm: new delivery on {date} in the {slot}. Reply YES to confirm.',
    confirm_address: 'Please confirm the new address: {line1}, landmark {landmark}, pincode {pincode}. Reply YES to confirm.',
    confirm_prepaid: 'Please confirm: switch to prepaid payment. Reply YES to confirm.',
    confirm_rto: 'Please confirm: cancel the order and return the parcel. Reply YES to confirm.',
    success_reattempt: 'Done. Your delivery is scheduled for {date} in the {slot}. Thank you.',
    success_address: 'Done. Your address is updated. Thank you.',
    success_prepaid: 'Done. Your order is now prepaid. Pay here: {link}',
    success_prepaid_nolink: 'Done. Your order is now prepaid.',
    success_rto: 'Done. The order will be returned. Thank you.',
    opt_out: 'You are opted out. We will not message you again.',
    abuse: 'Sorry for the trouble. I will stop here. For help, contact our support team.',
    no_promise: 'I cannot offer a discount or refund. I can arrange another delivery attempt or return the parcel. What would you like?',
    redirect: 'I can only help with this delivery. Would you like a new delivery time, an address change, online payment, or to cancel?',
    ask_again: 'I did not understand. Please tell me if you want a new delivery time, a new address, prepaid payment, or to cancel.',
    ask_change: 'What would you like to change: the date, the time slot, the address, or cancel?',
    handover: 'I am passing this chat to our team. They will help you.',
    invalid_date_sunday: 'We cannot deliver on Sunday. Please choose another date: {dates}.',
    invalid_date_range: 'Please choose a date from today to 3 days ahead, except Sunday. Available dates: {dates}.',
    ask_date: 'Which day works for you? Available dates: {dates}.',
    ask_slot: 'Which time slot works: morning, afternoon or evening?',
    ask_address_full: 'Please send the full address with house or flat number, landmark and 6-digit pincode.',
    ask_house: 'Please send the house or flat number with the address.',
    ask_landmark: 'Please send a landmark near the address.',
    ask_pincode: 'Please send the 6-digit pincode.',
    ask_city: 'Please send the city name for this pincode.',
    bad_pincode: 'That pincode is not valid. Please send a 6-digit pincode.',
    unserviceable: 'We do not deliver to pincode {pincode}. Please send another pincode.',
    reminder: 'Reminder: your parcel is still waiting. Please reply to choose a new delivery time, address, prepaid payment, or cancel.',
    error: 'I could not save that yet. Our team will check and contact you.',
    closed_reply: 'This chat is closed. I can no longer make changes here.',
    not_allowed: 'I cannot offer that option for this order. I can arrange another delivery attempt or a return. What would you like?',
    initial_generic: 'Hi, your parcel delivery failed. Please reply and I will help with this delivery. Reply STOP to opt out.',
  },
  hi: {
    initial_reattempt: 'नमस्ते, आपके पार्सल की डिलीवरी नहीं हो सकी। कृपया नया दिन और समय बताएं: सुबह, दोपहर या शाम। आज से 3 दिन तक, रविवार छोड़कर। बंद करने के लिए STOP लिखें।',
    initial_address: 'नमस्ते, आपके पार्सल का पता अधूरा है। कृपया मकान या फ्लैट नंबर, लैंडमार्क और 6 अंकों का पिनकोड भेजें। बंद करने के लिए STOP लिखें।',
    initial_cod: 'नमस्ते, आपके पार्सल की डिलीवरी नहीं हो सकी। आप ऑनलाइन भुगतान कर सकते हैं या नई डिलीवरी का समय ले सकते हैं। बंद करने के लिए STOP लिखें।',
    initial_refused: 'नमस्ते, आपके पार्सल की डिलीवरी नहीं हो सकी। क्या आप फिर से डिलीवरी चाहते हैं या वापसी चाहते हैं? बंद करने के लिए STOP लिखें।',
    confirm_reattempt: 'कृपया पुष्टि करें: नई डिलीवरी {date} को {slot} में। पुष्टि के लिए YES लिखें।',
    confirm_address: 'कृपया नए पते की पुष्टि करें: {line1}, लैंडमार्क {landmark}, पिनकोड {pincode}। पुष्टि के लिए YES लिखें।',
    confirm_prepaid: 'कृपया पुष्टि करें: ऑनलाइन (प्रीपेड) भुगतान। पुष्टि के लिए YES लिखें।',
    confirm_rto: 'कृपया पुष्टि करें: ऑर्डर रद्द करके पार्सल वापस भेजना है। पुष्टि के लिए YES लिखें।',
    success_reattempt: 'हो गया। आपकी डिलीवरी {date} को {slot} में तय है। धन्यवाद।',
    success_address: 'हो गया। आपका पता अपडेट हो गया है। धन्यवाद।',
    success_prepaid: 'हो गया। आपका ऑर्डर अब प्रीपेड है। यहाँ भुगतान करें: {link}',
    success_prepaid_nolink: 'हो गया। आपका ऑर्डर अब प्रीपेड है।',
    success_rto: 'हो गया। ऑर्डर वापस भेजा जाएगा। धन्यवाद।',
    opt_out: 'आपने संदेश बंद कर दिए हैं। हम आपको फिर संदेश नहीं भेजेंगे।',
    abuse: 'परेशानी के लिए माफ़ी। मैं यहीं रोकता हूँ। मदद के लिए हमारी सपोर्ट टीम से संपर्क करें।',
    no_promise: 'मैं छूट या रिफंड नहीं दे सकता। मैं फिर से डिलीवरी या वापसी की व्यवस्था कर सकता हूँ। आप क्या चाहेंगे?',
    redirect: 'मैं केवल इस डिलीवरी में मदद कर सकता हूँ। क्या आप नई डिलीवरी, पता बदलाव, ऑनलाइन भुगतान या रद्द करना चाहते हैं?',
    ask_again: 'मैं समझ नहीं पाया। कृपया बताएं: नई डिलीवरी, नया पता, ऑनलाइन भुगतान या रद्द करना।',
    ask_change: 'आप क्या बदलना चाहते हैं: दिन, समय, पता, या रद्द करना?',
    handover: 'मैं यह बात हमारी टीम को दे रहा हूँ। वे आपकी मदद करेंगे।',
    invalid_date_sunday: 'रविवार को डिलीवरी नहीं हो सकती। कृपया दूसरा दिन चुनें: {dates}।',
    invalid_date_range: 'कृपया आज से 3 दिन तक की तारीख चुनें, रविवार छोड़कर। उपलब्ध तारीखें: {dates}।',
    ask_date: 'कौन सा दिन ठीक है? उपलब्ध तारीखें: {dates}।',
    ask_slot: 'कौन सा समय ठीक है: सुबह, दोपहर या शाम?',
    ask_address_full: 'कृपया पूरा पता भेजें: मकान या फ्लैट नंबर, लैंडमार्क और 6 अंकों का पिनकोड।',
    ask_house: 'कृपया पते के साथ मकान या फ्लैट नंबर भेजें।',
    ask_landmark: 'कृपया पते के पास का लैंडमार्क भेजें।',
    ask_pincode: 'कृपया 6 अंकों का पिनकोड भेजें।',
    ask_city: 'कृपया इस पिनकोड के लिए शहर का नाम भेजें।',
    bad_pincode: 'यह पिनकोड सही नहीं है। कृपया 6 अंकों का पिनकोड भेजें।',
    unserviceable: 'हम पिनकोड {pincode} पर डिलीवरी नहीं करते। कृपया दूसरा पिनकोड भेजें।',
    reminder: 'याद दिलाना: आपका पार्सल अभी इंतज़ार कर रहा है। कृपया नई डिलीवरी, पता, ऑनलाइन भुगतान या रद्द करने के लिए जवाब दें।',
    error: 'मैं इसे अभी सेव नहीं कर पाया। हमारी टीम जांच करके आपसे संपर्क करेगी।',
    closed_reply: 'यह चैट बंद है। अब यहाँ कोई बदलाव नहीं हो सकता।',
    not_allowed: 'इस ऑर्डर के लिए मैं यह विकल्प नहीं दे सकता। मैं फिर से डिलीवरी या वापसी की व्यवस्था कर सकता हूँ। आप क्या चाहेंगे?',
    initial_generic: 'नमस्ते, आपके पार्सल की डिलीवरी नहीं हो सकी। कृपया जवाब दें, मैं इस डिलीवरी में मदद करूँगा। बंद करने के लिए STOP लिखें।',
  },
  hinglish: {
    initial_reattempt: 'Hi, aapke parcel ki delivery nahi ho payi. Naye delivery ke liye din aur slot batayein: subah, dopahar ya shaam. Aaj se 3 din tak, Sunday chhod kar. Band karne ke liye STOP likhein.',
    initial_address: 'Hi, aapke parcel ka address adhoora hai. Kripya house ya flat number, landmark aur 6-digit pincode bhejein. Band karne ke liye STOP likhein.',
    initial_cod: 'Hi, aapke parcel ki delivery nahi ho payi. Aap online pay kar sakte hain ya naya delivery time le sakte hain. Band karne ke liye STOP likhein.',
    initial_refused: 'Hi, aapke parcel ki delivery nahi ho payi. Kya aap phir se delivery chahte hain ya return chahte hain? Band karne ke liye STOP likhein.',
    confirm_reattempt: 'Please confirm: nayi delivery {date} ko {slot} mein. Confirm karne ke liye YES likhein.',
    confirm_address: 'Please confirm naya address: {line1}, landmark {landmark}, pincode {pincode}. Confirm ke liye YES likhein.',
    confirm_prepaid: 'Please confirm: prepaid payment par switch karna hai. Confirm ke liye YES likhein.',
    confirm_rto: 'Please confirm: order cancel karke parcel wapas bhejna hai. Confirm ke liye YES likhein.',
    success_reattempt: 'Ho gaya. Aapki delivery {date} ko {slot} mein set hai. Dhanyavaad.',
    success_address: 'Ho gaya. Aapka address update ho gaya hai. Dhanyavaad.',
    success_prepaid: 'Ho gaya. Aapka order ab prepaid hai. Yahan pay karein: {link}',
    success_prepaid_nolink: 'Ho gaya. Aapka order ab prepaid hai.',
    success_rto: 'Ho gaya. Order wapas bheja jayega. Dhanyavaad.',
    opt_out: 'Aapne opt out kar diya hai. Hum aapko phir message nahi karenge.',
    abuse: 'Pareshani ke liye sorry. Main yahin rokta hoon. Help ke liye hamari support team se contact karein.',
    no_promise: 'Main discount ya refund nahi de sakta. Main dobara delivery ya return arrange kar sakta hoon. Aap kya chahenge?',
    redirect: 'Main sirf is delivery mein help kar sakta hoon. Kya aap naya delivery time, address change, online payment ya cancel karna chahte hain?',
    ask_again: 'Main samajh nahi paya. Kripya batayein: naya delivery time, naya address, online payment ya cancel.',
    ask_change: 'Aap kya change karna chahte hain: date, time slot, address, ya cancel?',
    handover: 'Main yeh chat hamari team ko de raha hoon. Woh aapki help karenge.',
    invalid_date_sunday: 'Sunday ko delivery nahi ho sakti. Kripya dusra din chunein: {dates}.',
    invalid_date_range: 'Kripya aaj se 3 din tak ki date chunein, Sunday chhod kar. Available dates: {dates}.',
    ask_date: 'Kaun sa din theek hai? Available dates: {dates}.',
    ask_slot: 'Kaun sa slot theek hai: subah, dopahar ya shaam?',
    ask_address_full: 'Kripya poora address bhejein: house ya flat number, landmark aur 6-digit pincode.',
    ask_house: 'Kripya address ke saath house ya flat number bhejein.',
    ask_landmark: 'Kripya address ke paas ka landmark bhejein.',
    ask_pincode: 'Kripya 6-digit pincode bhejein.',
    ask_city: 'Kripya is pincode ke liye city ka naam bhejein.',
    bad_pincode: 'Yeh pincode sahi nahi hai. Kripya 6-digit pincode bhejein.',
    unserviceable: 'Hum pincode {pincode} par delivery nahi karte. Kripya dusra pincode bhejein.',
    reminder: 'Reminder: aapka parcel abhi wait kar raha hai. Kripya naya delivery time, address, online payment ya cancel ke liye reply karein.',
    error: 'Main ise abhi save nahi kar paya. Hamari team check karke aapse contact karegi.',
    closed_reply: 'Yeh chat band hai. Ab yahan koi change nahi ho sakta.',
    not_allowed: 'Is order ke liye main yeh option nahi de sakta. Main dobara delivery ya return arrange kar sakta hoon. Aap kya chahenge?',
    initial_generic: 'Hi, aapke parcel ki delivery nahi ho payi. Kripya reply karein, main is delivery mein help karunga. Band karne ke liye STOP likhein.',
  },
  ta: {
    initial_reattempt: 'வணக்கம், உங்கள் பார்சல் டெலிவரி தோல்வியடைந்தது. புதிய டெலிவரிக்கு நாள் மற்றும் நேரம் சொல்லுங்கள்: காலை, மதியம் அல்லது மாலை. இன்று முதல் 3 நாட்கள் வரை, ஞாயிறு தவிர. விலக STOP எழுதுங்கள்.',
    initial_address: 'வணக்கம், உங்கள் பார்சல் முகவரி முழுமையாக இல்லை. வீட்டு அல்லது பிளாட் எண், அடையாளம் மற்றும் 6 இலக்க பின்கோடு அனுப்புங்கள். விலக STOP எழுதுங்கள்.',
    initial_cod: 'வணக்கம், உங்கள் பார்சல் டெலிவரி தோல்வியடைந்தது. ஆன்லைனில் பணம் செலுத்தலாம் அல்லது புதிய டெலிவரி நேரம் பெறலாம். விலக STOP எழுதுங்கள்.',
    initial_refused: 'வணக்கம், உங்கள் பார்சல் டெலிவரி தோல்வியடைந்தது. மீண்டும் டெலிவரி வேண்டுமா அல்லது திருப்பி அனுப்ப வேண்டுமா? விலக STOP எழுதுங்கள்.',
    confirm_reattempt: 'உறுதிப்படுத்தவும்: புதிய டெலிவரி {date} அன்று {slot} நேரத்தில். உறுதிப்படுத்த YES எழுதுங்கள்.',
    confirm_address: 'புதிய முகவரியை உறுதிப்படுத்தவும்: {line1}, அடையாளம் {landmark}, பின்கோடு {pincode}. உறுதிப்படுத்த YES எழுதுங்கள்.',
    confirm_prepaid: 'உறுதிப்படுத்தவும்: ஆன்லைன் (ப்ரீபெய்டு) பணம். உறுதிப்படுத்த YES எழுதுங்கள்.',
    confirm_rto: 'உறுதிப்படுத்தவும்: ஆர்டரை ரத்து செய்து பார்சலை திருப்பி அனுப்ப வேண்டும். உறுதிப்படுத்த YES எழுதுங்கள்.',
    success_reattempt: 'முடிந்தது. உங்கள் டெலிவரி {date} அன்று {slot} நேரத்தில் திட்டமிடப்பட்டுள்ளது. நன்றி.',
    success_address: 'முடிந்தது. உங்கள் முகவரி புதுப்பிக்கப்பட்டது. நன்றி.',
    success_prepaid: 'முடிந்தது. உங்கள் ஆர்டர் இப்போது ப்ரீபெய்டு. இங்கே செலுத்துங்கள்: {link}',
    success_prepaid_nolink: 'முடிந்தது. உங்கள் ஆர்டர் இப்போது ப்ரீபெய்டு.',
    success_rto: 'முடிந்தது. ஆர்டர் திருப்பி அனுப்பப்படும். நன்றி.',
    opt_out: 'நீங்கள் விலகிவிட்டீர்கள். இனி நாங்கள் செய்தி அனுப்ப மாட்டோம்.',
    abuse: 'தொல்லைக்கு மன்னிக்கவும். நான் இங்கே நிற்கிறேன். உதவிக்கு எங்கள் சப்போர்ட் டீமை தொடர்பு கொள்ளுங்கள்.',
    no_promise: 'நான் தள்ளுபடி அல்லது பணத்தை திருப்பி தர முடியாது. மீண்டும் டெலிவரி அல்லது திருப்பி அனுப்ப உதவ முடியும். உங்களுக்கு எது வேண்டும்?',
    redirect: 'நான் இந்த டெலிவரிக்கு மட்டுமே உதவ முடியும். புதிய டெலிவரி நேரம், முகவரி மாற்றம், ஆன்லைன் பணம் அல்லது ரத்து செய்ய வேண்டுமா?',
    ask_again: 'எனக்கு புரியவில்லை. புதிய டெலிவரி நேரம், புதிய முகவரி, ஆன்லைன் பணம் அல்லது ரத்து செய்ய வேண்டுமா என்று சொல்லுங்கள்.',
    ask_change: 'எதை மாற்ற வேண்டும்: நாள், நேரம், முகவரி, அல்லது ரத்து?',
    handover: 'இந்த உரையாடலை எங்கள் டீமுக்கு அனுப்புகிறேன். அவர்கள் உதவுவார்கள்.',
    invalid_date_sunday: 'ஞாயிற்றுக்கிழமை டெலிவரி செய்ய முடியாது. வேறு நாள் தேர்வு செய்யுங்கள்: {dates}.',
    invalid_date_range: 'இன்று முதல் 3 நாட்கள் வரை, ஞாயிறு தவிர ஒரு நாள் தேர்வு செய்யுங்கள். கிடைக்கும் நாட்கள்: {dates}.',
    ask_date: 'எந்த நாள் வசதி? கிடைக்கும் நாட்கள்: {dates}.',
    ask_slot: 'எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?',
    ask_address_full: 'முழு முகவரியை அனுப்புங்கள்: வீட்டு அல்லது பிளாட் எண், அடையாளம் மற்றும் 6 இலக்க பின்கோடு.',
    ask_house: 'முகவரியுடன் வீட்டு அல்லது பிளாட் எண்ணை அனுப்புங்கள்.',
    ask_landmark: 'முகவரிக்கு அருகில் உள்ள அடையாளத்தை அனுப்புங்கள்.',
    ask_pincode: '6 இலக்க பின்கோடு அனுப்புங்கள்.',
    ask_city: 'இந்த பின்கோடுக்கு நகரத்தின் பெயரை அனுப்புங்கள்.',
    bad_pincode: 'அந்த பின்கோடு சரியில்லை. 6 இலக்க பின்கோடு அனுப்புங்கள்.',
    unserviceable: 'நாங்கள் பின்கோடு {pincode} க்கு டெலிவரி செய்ய மாட்டோம். வேறு பின்கோடு அனுப்புங்கள்.',
    reminder: 'நினைவூட்டல்: உங்கள் பார்சல் இன்னும் காத்திருக்கிறது. புதிய டெலிவரி நேரம், முகவரி, ஆன்லைன் பணம் அல்லது ரத்து செய்ய பதிலளிக்கவும்.',
    error: 'அதை இப்போது சேமிக்க முடியவில்லை. எங்கள் டீம் பார்த்து உங்களை தொடர்பு கொள்ளும்.',
    closed_reply: 'இந்த அரட்டை மூடப்பட்டது. இப்போது இங்கே மாற்றம் செய்ய முடியாது.',
    not_allowed: 'இந்த ஆர்டருக்கு அந்த விருப்பத்தை என்னால் வழங்க முடியாது. மீண்டும் டெலிவரி அல்லது திருப்பி அனுப்ப உதவ முடியும். உங்களுக்கு எது வேண்டும்?',
    initial_generic: 'வணக்கம், உங்கள் பார்சல் டெலிவரி தோல்வியடைந்தது. பதிலளிக்கவும், நான் இந்த டெலிவரியில் உதவுவேன். விலக STOP எழுதுங்கள்.',
  },
};

// Allowlist categories for every outbound agent message.
// - success: only allowed immediately after a matching TMS write succeeded.
// - confirm: confirmation request for a pending action.
// - opening: first message before any customer reply.
// - question: questions and clarifications that ask what the customer wants.
// - system: code-owned state replies (opt-out, error, closed, handover, reminder).
export const TEMPLATE_KINDS = {
  success: ['success_reattempt', 'success_address', 'success_prepaid', 'success_prepaid_nolink', 'success_rto'],
  confirm: ['confirm_reattempt', 'confirm_address', 'confirm_prepaid', 'confirm_rto'],
  opening: ['initial_reattempt', 'initial_address', 'initial_cod', 'initial_refused', 'initial_generic'],
  question: [
    'no_promise', 'redirect', 'ask_again', 'ask_change', 'invalid_date_sunday', 'invalid_date_range',
    'ask_date', 'ask_slot', 'ask_address_full', 'ask_house', 'ask_landmark', 'ask_pincode',
    'ask_city', 'bad_pincode', 'unserviceable', 'not_allowed',
  ],
  system: ['opt_out', 'abuse', 'handover', 'reminder', 'error', 'closed_reply'],
};

export function templateKind(key) {
  for (const [kind, keys] of Object.entries(TEMPLATE_KINDS)) {
    if (keys.includes(key)) return kind;
  }
  return null;
}

export function isKnownTemplate(lang, key) {
  return typeof (T[lang] || T.en)?.[key] === 'string' && typeof T.en?.[key] === 'string';
}

export function tpl(lang, key, vars = {}) {
  const table = T[lang] || T.en;
  let text = table[key] ?? T.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
  return text;
}
