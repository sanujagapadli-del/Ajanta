// Ajanta Sahayak — fixed replies, word lists and page guides.
// Edit the text here to change what Sahayak says; the panel code is in sahayak.js.
// Each reply has hi (Hinglish, default) and en (used when the question is in plain English).
window.SAHAYAK_KB = {
  text: {
    greet: {
      hi: 'Namaste {name} ji! Main Ajanta Sahayak hoon, ERP ka help panel. Kya madad karun?',
      en: 'Hello {name}! I am Ajanta Sahayak, the ERP help panel. How can I help?'
    },
    hello: {
      hi: 'Namaste ji! Kisi page, FMS step ya Ord / PO / C number ke baare me puchhiye.',
      en: 'Hello! Ask about any page, FMS step, or an Ord / PO / C number.'
    },
    thanks: { hi: 'Aapka swagat hai ji.', en: 'You are welcome.' },
    unknown: {
      hi: 'Iska jawab abhi mere paas nahi hai. Aapka sawaal note kar liya hai, taaki admin iska jawab jod sake.',
      en: 'I do not have an answer for this yet. Your question has been noted so the admin can add one.'
    },
    blocked: {
      hi: 'Ye jaankari Sahayak se nahi milti, ji. Salary, personal details aur profit / cost ki baat yahan nahi hoti.',
      en: 'Sahayak does not share this. Salary, personal details and profit / cost are not covered here.'
    },
    offTopic: {
      hi: 'Main sirf ERP aur Ajanta ke kaam me madad karta hoon, ji. ERP ke baare me kuch puchhiye.',
      en: 'I can only help with the ERP and Ajanta work. Please ask something about the ERP.'
    },
    noChange: {
      hi: 'Sahayak sirf jaankari deta hai, kuch badal nahi sakta. Ye kaam page par khud karna hoga. Tarika neeche hai:',
      en: 'Sahayak only gives information and cannot change anything. Please do this on the page yourself. Here is how:'
    },
    noChangeBare: {
      hi: 'Sahayak sirf jaankari deta hai, kuch badal nahi sakta. Ye kaam page par khud karna hoga.',
      en: 'Sahayak only gives information and cannot change anything. Please do this on the page yourself.'
    },
    askRef: {
      hi: 'Number likhiye, jaise Ord-0552, PO-0099 ya C-228.',
      en: 'Type the number, for example Ord-0552, PO-0099 or C-228.'
    },
    refNotFound: { hi: '{ref} nahi mila. Number ek baar check kar lijiye.', en: '{ref} was not found. Please check the number.' },
    refNoAccess: { hi: 'Ye page aapke login par khula nahi hai, isliye status nahi dikha sakta.', en: 'You do not have access to this page, so I cannot show its status.' },
    pickFms: { hi: 'Kaunsa FMS samjhaun?', en: 'Which FMS should I explain?' },
    pageNoGuide: {
      hi: 'Is page ki guide abhi nahi bani hai. Apna sawaal seedha likhiye.',
      en: 'There is no guide for this page yet. Please type your question.'
    },
    busy: {
      hi: 'Abhi jawab nahi aa paya. Thodi der me dobara try kijiye.',
      en: 'Could not get the answer right now. Please try again in a little while.'
    },
    offline: { hi: 'Internet nahi hai. Connection aane par dobara try kijiye.', en: 'No internet. Please try again when you are back online.' },
    tooLong: { hi: 'Sawaal chhota likhiye (300 akshar tak).', en: 'Please keep the question short (up to 300 characters).' },
    alsoSee: { hi: 'Ye bhi dekhiye:', en: 'See also:' },
    nothingPending: { hi: 'Aapka koi kaam pending nahi hai. Badhiya!', en: 'Nothing is pending for you.' }
  },

  // Chips on the first screen. "page" = the ERP page the panel was opened on.
  chips: [
    { id: 'pending', hi: 'Mere pending kaam', en: 'My pending work' },
    { id: 'howPage', hi: 'Ye page kaise use karein', en: 'How to use this page' },
    { id: 'status', hi: 'Order status dekho', en: 'Check a status' },
    { id: 'fms', hi: 'FMS steps samjhao', en: 'Explain FMS steps' }
  ],

  // Words that mean the same thing. The first word of each group is used for matching.
  synonyms: [
    ['order', 'ord', 'aadesh', 'ऑर्डर', 'आर्डर'],
    ['bill', 'invoice', 'billing', 'बिल'],
    ['complaint', 'shikayat', 'shikayet', 'शिकायत', 'service'],
    ['purchase', 'kharid', 'kharidi', 'po', 'खरीद'],
    ['leave', 'chhutti', 'chutti', 'holiday', 'छुट्टी'],
    ['attendance', 'hajri', 'haziri', 'punch', 'हाजिरी'],
    ['kilometer', 'km', 'kilometre', 'meter'],
    ['pending', 'baki', 'baaki', 'bacha', 'atka', 'atki', 'बाकी'],
    ['delegation', 'delegate', 'kaam', 'task', 'tasks'],
    ['dealer', 'party', 'counter', 'customer', 'grahak'],
    ['goods', 'maal', 'saman', 'samaan', 'stock'],
    ['photo', 'pic', 'picture', 'image', 'tasveer'],
    ['cancel', 'radd', 'hatana', 'hatao'],
    ['step', 'steps', 'stage'],
    ['replacement', 'badla', 'badli', 'replace'],
    ['cheque', 'chek'],
    ['payment', 'collection', 'paisa', 'vasooli', 'wasooli'],
    ['mechanic', 'mistri', 'technician']
  ],

  // Words ignored in matching (question words, fillers).
  stop: ['kaise', 'kese', 'kaisa', 'kya', 'kyu', 'kyun', 'kyon', 'hai', 'hain', 'ho', 'tha', 'the', 'ka', 'ki', 'ke', 'ko', 'me', 'mein', 'mai', 'se', 'par', 'pe', 'aur', 'ya', 'bhi', 'to', 'toh', 'na', 'nahi', 'nhi', 'ek', 'koi', 'kuch', 'karna', 'karne', 'karte', 'karein', 'kare', 'karu', 'karun', 'kar', 'kre', 'krna', 'hota', 'hoti', 'hote', 'jata', 'jati', 'jaate', 'kab', 'kaha', 'kahan', 'kon', 'kaun', 'mera', 'meri', 'mere', 'apna', 'apne', 'ye', 'yeh', 'wo', 'woh', 'is', 'us', 'please', 'plz', 'pls', 'bata', 'batao', 'bataiye', 'batayein', 'samjhao', 'samjhaiye', 'ji', 'sir', 'madam', 'how', 'what', 'why', 'when', 'where', 'who', 'do', 'does', 'did', 'i', 'my', 'me', 'we', 'a', 'an', 'the', 'of', 'in', 'on', 'for', 'and', 'or', 'can', 'is', 'are', 'it', 'this', 'that', 'with', 'tell', 'about'],

  // Topics Sahayak never answers. Matched on whole words.
  blockedWords: ['salary', 'salry', 'tankhwa', 'tankhwah', 'tankha', 'vetan', 'pagar', 'pagaar', 'aadhaar', 'aadhar', 'adhar', 'pan card', 'pan number', 'bank account', 'account number', 'ifsc', 'password', 'otp', 'profit', 'munafa', 'margin', 'gross profit', 'net profit', 'gp', 'np', 'cost price', 'landing cost', 'kharid rate', 'purchase rate', 'वेतन', 'सैलरी', 'मुनाफा'],
  offTopicWords: ['joke', 'chutkula', 'weather', 'mausam', 'cricket', 'match score', 'movie', 'film', 'song', 'gaana', 'gana', 'news', 'shayari', 'poem', 'kavita likho', 'recipe', 'horoscope', 'rashifal', 'bitcoin', 'share market'],
  // Asking Sahayak to do something (not how to do it).
  actionWords: ['kar do', 'kardo', 'kar dijiye', 'kar dena', 'kar de', 'bana do', 'banado', 'bana dijiye', 'delete karo', 'approve karo', 'cancel karo', 'done karo', 'mark karo', 'bhej do', 'bhejdo', 'update karo', 'change karo', 'badal do', 'please do', 'do it'],
  howWords: ['kaise', 'kese', 'how', 'kya', 'kyu', 'kyun', 'kab', 'kaun', 'kaha', 'kahan', 'tarika', 'process'],
  greetWords: ['hi', 'hii', 'hello', 'helo', 'hey', 'namaste', 'namaskar', 'ram ram', 'good morning', 'gm', 'नमस्ते'],
  thanksWords: ['thanks', 'thank you', 'thanku', 'thx', 'dhanyavad', 'dhanyawad', 'shukriya', 'धन्यवाद'],
  pendingWords: ['mere pending', 'mera pending', 'pending kaam', 'pending task', 'baki kaam', 'baaki kaam', 'mera kaam', 'mere kaam', 'my pending', 'my tasks', 'my work'],

  // Page guides (filled in batch 4). Shape:
  // { page: 'o2d-fms', title: '...', keywords: '...', text: '...', steps: ['...'] }
  guides: []
};
