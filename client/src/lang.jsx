import { useSyncExternalStore } from 'react';

// Customer pages in Hindi. Each phrase is looked up by its English text, so anything not listed stays in English.
// Restaurant names, dishes and menus stay as the restaurants wrote them.
const HINDI = {
  Cart: 'कार्ट', Orders: 'ऑर्डर', Dining: 'डाइनिंग', Gold: 'गोल्ड', Wallet: 'वॉलेट', 'Log in': 'लॉग इन', 'Log out': 'लॉग आउट', 'Sign up': 'साइन अप',
  'Add restaurant': 'रेस्टोरेंट जोड़ें', 'Skip to content': 'मुख्य भाग पर जाएँ',
  'What are you hungry for?': 'आज क्या खाने का मन है?', 'Deliver to': 'यहाँ पहुँचाएँ', City: 'शहर', 'Choose a location': 'जगह चुनें',
  'My current location': 'मेरी अभी की जगह', 'Finding you…': 'आपकी जगह ढूँढ रहे हैं…',
  'Search for biryani, pizza or a restaurant': 'बिरयानी, पिज़्ज़ा या कोई रेस्टोरेंट खोजें', Search: 'खोजें', 'Veg mode': 'वेज मोड',
  'All cuisines': 'सभी व्यंजन', 'Sort by': 'क्रम', Recommended: 'सुझाए गए', 'Nearest first': 'सबसे पास पहले', 'Highest rated': 'सबसे अच्छी रेटिंग',
  'Fastest delivery': 'सबसे जल्दी डिलीवरी', 'Lowest cost': 'सबसे कम दाम', 'Pure veg': 'शुद्ध शाकाहारी', 'Open now': 'अभी खुले', Favourites: 'पसंदीदा',
  'Clear all': 'सब हटाएँ', 'Offers for you': 'आपके लिए ऑफ़र', 'What’s on your mind?': 'आज क्या खाएँगे?', 'Order again': 'फिर से ऑर्डर करें',
  'Top rated': 'टॉप रेटेड', 'Recently viewed': 'हाल ही में देखे', 'Good to know': 'जानने लायक', 'Sold out, back at {time}': 'खत्म, {time} पर वापस', 'The same as your last tip. Change it any time.': 'पिछली बार जितनी टिप। कभी भी बदलें।', 'Closes in {n} min': '{n} मिनट में बंद', 'Tell me when it is back': 'वापस आने पर बताएं', 'We will tell you when it is back. Cancel': 'वापस आने पर हम बताएंगे। रद्द करें', 'Customer photos ({n})': 'ग्राहकों की फ़ोटो ({n})', 'Trending this week': 'इस हफ़्ते लोकप्रिय', 'Trending near you this week': 'इस हफ़्ते आपके पास लोकप्रिय', 'New on Tomato': 'Tomato पर नए',
  Restaurants: 'रेस्टोरेंट', Dishes: 'व्यंजन', 'Show map': 'मैप देखें', 'Show list': 'सूची देखें', 'No restaurants found': 'कोई रेस्टोरेंट नहीं मिला',
  '{n} restaurant in {city}': '{city} में {n} रेस्टोरेंट', '{n} restaurants in {city}': '{city} में {n} रेस्टोरेंट', 'Loading restaurants…': 'रेस्टोरेंट लोड हो रहे हैं…',
  '{n} min': '{n} मिनट', '₹{n} for two': 'दो लोगों के लिए ₹{n}', 'Too far to deliver': 'डिलीवरी के लिए बहुत दूर', New: 'नया',
  Overview: 'जानकारी', Menu: 'मेनू', Reviews: 'रिव्यू', Photos: 'फ़ोटो', 'Search this menu': 'इस मेनू में खोजें', Add: 'जोड़ें', 'Add {name}': '{name} जोड़ें',
  About: 'के बारे में', Cuisines: 'व्यंजन', 'Average cost': 'औसत खर्च', Hours: 'समय', Food: 'खाना', Location: 'पता', 'Popular dishes': 'लोकप्रिय व्यंजन',
  'Your cart': 'आपका कार्ट', 'Your cart is empty': 'आपका कार्ट खाली है', 'Add dishes from a restaurant to start an order.': 'ऑर्डर शुरू करने के लिए किसी रेस्टोरेंट से व्यंजन जोड़ें।',
  'Browse restaurants': 'रेस्टोरेंट देखें', From: 'रेस्टोरेंट', Coupon: 'कूपन', 'Coupon code': 'कूपन कोड', Apply: 'लगाएँ', Use: 'लगाएँ', Remove: 'हटाएँ',
  Bill: 'बिल', 'Continue to checkout': 'चेकआउट पर जाएँ', 'Complete your meal': 'अपना खाना पूरा करें', 'Not available now': 'अभी उपलब्ध नहीं',
  'Item total': 'व्यंजनों का कुल', Delivery: 'डिलीवरी', Free: 'मुफ़्त', 'Tax (5%)': 'टैक्स (5%)', Total: 'कुल', 'To pay': 'देना है',
  'Platform fee': 'प्लेटफ़ॉर्म शुल्क', Packaging: 'पैकेजिंग', 'Tip for the delivery agent': 'डिलीवरी पार्टनर के लिए टिप', 'From your wallet': 'आपके वॉलेट से',
  Checkout: 'चेकआउट', 'Delivery instructions': 'डिलीवरी के निर्देश', When: 'कब', 'As soon as possible': 'जितनी जल्दी हो सके', 'Schedule for later': 'बाद के लिए तय करें',
  'Tip your delivery agent': 'डिलीवरी पार्टनर को टिप दें', 'No tip': 'टिप नहीं', 'Pay with': 'भुगतान का तरीका', 'Cash on delivery': 'कैश ऑन डिलीवरी',
  'Place order': 'ऑर्डर करें', 'How you get your food': 'खाना कैसे लेंगे', 'Pick up myself': 'खुद ले जाऊँगा', 'Pick up from': 'यहाँ से लें:', 'Pay at the counter': 'काउंटर पर भुगतान', Collected: 'ले लिया', Sponsored: 'प्रायोजित', Allergies: 'एलर्जी', Nuts: 'मेवे', Dairy: 'दूध से बनी चीज़ें', Gluten: 'ग्लूटेन', nuts: 'मेवे', dairy: 'दूध से बनी चीज़ें', gluten: 'ग्लूटेन', 'Save allergies': 'एलर्जी सेव करें', 'Saved.': 'सेव हो गया।', 'Contains {list}, which you are allergic to': 'इसमें {list} है, जिससे आपको एलर्जी है', 'Check before ordering': 'ऑर्डर से पहले देख लें', '{name} contains {list}': '{name} में {list} है', 'I know, and want to order it anyway': 'मुझे पता है, फिर भी ऑर्डर करना है', 'We will warn you about dishes that contain these, on menus and before you order. Restaurants mark their dishes themselves, so tell them in your order note too.': 'जिन डिश में ये होंगे, उनके बारे में हम मेन्यू पर और ऑर्डर से पहले बताएँगे। रेस्टोरेंट अपनी डिश खुद मार्क करते हैं, इसलिए ऑर्डर नोट में भी बता दें।', 'How was your order from {name}?': '{name} से आपका ऑर्डर कैसा था?', 'Thanks! You gave {name} {n} stars.': 'धन्यवाद! आपने {name} को {n} स्टार दिए।', '{n} star': '{n} स्टार', '{n} stars': '{n} स्टार', 'Write a review': 'रिव्यू लिखें', 'Not now': 'अभी नहीं', 'Closed today for a holiday': 'आज छुट्टी के कारण बंद', 'Your delivery agent is at your door and cannot reach you. Please answer by {time}, or the order may be taken back.': 'डिलीवरी एजेंट आपके दरवाज़े पर है और आपसे संपर्क नहीं कर पा रहा। कृपया {time} तक जवाब दें, नहीं तो ऑर्डर वापस ले जाया जा सकता है।', 'Sold out for today': 'आज के लिए खत्म', 'Add a note for the kitchen': 'किचन के लिए नोट जोड़ें', 'For example: less spicy, no onion': 'जैसे: कम तीखा, प्याज़ नहीं', 'Note for the kitchen about {name}': '{name} के लिए किचन को नोट', Note: 'नोट', 'Tell me when it opens': 'खुलने पर मुझे बताएँ', 'Egg is fine': 'अंडा चलेगा', "Today's special": 'आज का खास', 'Your favourite dishes': 'आपके पसंदीदा व्यंजन', 'One stop before you: {name} is delivering another order on the way first.': 'आपसे पहले एक स्टॉप: {name} रास्ते में पहले एक और ऑर्डर पहुँचा रहे हैं।', Cancel: 'रद्द करें', 'We will tell you when {name} opens.': '{name} खुलने पर हम आपको बताएँगे।', 'to be told when it opens.': 'ताकि खुलने पर आपको बताया जाए।', 'Left at your door': 'आपके दरवाज़े पर छोड़ा गया', 'Your food at the door, taken by the delivery agent. Opens full size.': 'दरवाज़े पर आपका खाना, डिलीवरी एजेंट की खींची फ़ोटो। पूरे साइज़ में खुलती है।', 'Keep {n}': '{n} रखें', 'Only {n} left today': 'आज सिर्फ़ {n} बचे हैं', "Don't send cutlery": 'चम्मच-कांटा न भेजें', 'Help cut plastic waste. The restaurant will leave out spoons, forks and napkins.': 'प्लास्टिक कचरा कम करें। रेस्टोरेंट चम्मच, कांटे और नैपकिन नहीं भेजेगा।', 'Served {from} to {until}': '{from} से {until} तक मिलता है',
  'Promised by {time}. If it is more than 10 minutes late, ₹{n} goes to your wallet.': '{time} तक पहुँचाने का वादा। 10 मिनट से ज़्यादा देर हुई तो ₹{n} आपके वॉलेट में।',
  'Sorry this order was late. ₹{n} is in your wallet.': 'माफ़ कीजिए, यह ऑर्डर देर से पहुँचा। ₹{n} आपके वॉलेट में है।', Bhubaneswar: 'भुवनेश्वर', Cuttack: 'कटक', Puri: 'पुरी', 'Your orders': 'आपके ऑर्डर',
  'Order placed': 'ऑर्डर हो गया', 'Waiting for payment': 'भुगतान का इंतज़ार', Confirmed: 'कन्फ़र्म हुआ', 'Being prepared': 'बन रहा है', 'Ready for pickup': 'पिकअप के लिए तैयार', 'On the way': 'रास्ते में', Delivered: 'पहुँच गया', Cancelled: 'रद्द',
};

const KEY = 'tomato-lang';
const listeners = new Set();
let lang = (() => { try { return localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en'; } catch { return 'en'; } })();
document.documentElement.lang = lang;

export function setLang(next) {
  lang = next;
  document.documentElement.lang = next;
  try { localStorage.setItem(KEY, next); } catch { /* remembered until the page closes */ }
  listeners.forEach((listener) => listener());
}

/** The phrase in the chosen language, with {name} filled in from `vars`. */
export const translate = (text, vars = {}) => ((lang === 'hi' && HINDI[text]) || text).replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? '');

/** Re-renders the component when the language changes. */
export function useLang() {
  useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => lang);
  return { lang, t: translate };
}

export function LangButton() {
  const { lang: current } = useLang();
  // Short on phones, where the top bar has little room. The full name is what screen readers say.
  const [next, name, short] = current === 'hi' ? ['en', 'English', 'EN'] : ['hi', 'हिन्दी', 'हि'];
  return <button className="link lang" lang={next} aria-label={name} onClick={() => setLang(next)}><span className="long">{name}</span><span className="short" aria-hidden>{short}</span></button>;
}
