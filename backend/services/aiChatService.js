import Chat from '../models/Chat.js';
import User from '../models/User.js';
import Student from '../models/Student.js';
import Teacher from '../models/Teacher.js';
import Attendance from '../models/Attendance.js';
import Fee from '../models/Fee.js';
import Homework from '../models/Homework.js';
import Exam from '../models/Exam.js';
import Notice from '../models/Notice.js';
import Transport from '../models/Transport.js';
import Payroll from '../models/Payroll.js';
import Setting from '../models/Setting.js';
import { ENV } from '../config/env.js';
import { getIO } from '../config/socket.js';
import { logger } from '../utils/logger.js';
import { escapeRegex } from '../middleware/securityMiddleware.js';
import { GoogleGenAI } from '@google/genai';

const ADMIN_ROLES = new Set(['super_admin', 'admin', 'principal']);
const STAFF_ROLES = new Set(['super_admin', 'admin', 'principal', 'teacher']);

/**
 * Intelligent Language & Script Detector with strict word boundaries.
 */
export const detectLanguage = (text) => {
  if (!text) return 'english';
  const trimmed = text.trim();

  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(trimmed)) {
    const hasUrdu =
      /[\u0679\u0688\u0691\u06BA\u06D2\u06C1\u0686\u067E\u06AF\u0698]/.test(trimmed) ||
      /\b(ہے|ہیں|تھا|تھی|تھے|کا|کی|کے|کو|میں|اور|پر|سے|یہ|وہ|کیا|کب|کون|کیسے|کتنا|کتنے|اسکول|چھٹی|حاضری|فیس|ہوم ورک|امتحان|شکریہ)\b/.test(
        trimmed
      );
    if (hasUrdu) return 'urdu_script';

    const hasArabic =
      /\b(مرحبا|أهلا|شكرا|كيف|ماذا|متى|أين|هل|طالب|مدرسة|معلم|امتحان|رسوم|واجب|عطلة|اليوم|غدا|حضور|جدول|نعم|لا)\b/.test(
        trimmed
      );
    if (hasArabic) return 'arabic_script';
    return 'urdu_script';
  }

  if (/[\u0900-\u097F]/.test(trimmed)) {
    return 'hindi_script';
  }

  const lower = trimmed.toLowerCase();

  if (
    /\b(assalam|walaykum|walaikum|aoa|khuda hafiz|allah hafiz|shabbakhair|shukriya|khushamdeed|baraye meherbani|mohtaram|talib-e-ilm|oqaat|madrasa|maktab|imtehan|wazahat|rabta|meharbani|hazri|mutalliq)\b/i.test(
      lower
    )
  ) {
    return 'roman_urdu';
  }

  if (
    /\b(kya|kaise|kese|kesa|kaisa|kab|kahan|kidhar|kitna|kitni|kitne|kitte|batao|bataiye|btao|btado|chutti|chhutti|chuti|kal|aaj|pariksha|bachha|bachhe|bacche|mera|meri|mere|karna|karein|kariye|kro|karo|krna|krdo|hoga|hogi|honge|raha|rahi|rahe|rha|hai|hain|nhi|nahi|bhaii|bhai|yrr|yaar|kuch|kuchh|sabal|sawal|jabab|jawab|padhai|padhata|padhati|padhta|shuru|kholo|band|chalta|chalega|khulega|khulta|khula|khulegi|khule|din|rehta|rehti|rehte|aap|aapka|aapki|aapke|tum|thik|theek|kaun|kon|kaunsi|kiska|kiski|kisko|shulk|dakhila|haziri|bata|bol|bolo|bataye|batayein|namaste|pranam|alvida|dhanyawad|haal|chaal|mujhe|muje|humko|kripya|bhejo|aya|aaya|aayi|aye|gaya|gayab|aa|aayega|aaye|rahega|aana|hona|baaki|baki|dena|dein|milega|milegi|lagta|lagti|lagte|diya|dega|degi|denge|lekin|magar|kyun|kyu|kyunki|likh|likho|pahada|tarikh|puche|pooche|pooch|chahiye|chiye|hota|hoti|hote|naam|pta|pata|samjhao|samjha|dera|derha|sabse|zyada)\b/i.test(
      lower
    )
  ) {
    return 'hinglish';
  }

  return 'english';
};

const formatDateReadable = (date) => {
  if (!date) return 'TBA';
  try {
    return new Date(date).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    });
  } catch {
    return String(date);
  }
};

const pickLang = (lang, map) => {
  if (map[lang]) return map[lang];
  if (lang === 'roman_urdu' && map.hinglish) return map.hinglish;
  if (lang === 'urdu_script' && map.hinglish) return map.urdu_script || map.hinglish;
  if (lang === 'arabic_script' && map.english) return map.arabic_script || map.english;
  return map.english || map.hinglish || '';
};

const normalizeQuery = (raw) =>
  (raw || '')
    .toLowerCase()
    .replace(/\b(kinti|kinta|kitn[raeiou]*|kitte)\b/g, 'kitne')
    .replace(/\bchhut+[iy]+(?:an)?\b/g, 'chhutti')
    .replace(/\bchut+[iy]+(?:an)?\b/g, 'chhutti')
    .replace(/\b(chh?oot[aeis]?|chh?ut[aeis]*|choota|chhuta|chuta)\b/g, 'chhuta')
    .replace(/\b(h|hn)\b/g, 'hai')
    .replace(/\b(nhi|nh|naa)\b/g, 'nahi')
    .replace(/\b(yrr|yr)\b/g, 'yaar')
    .replace(/\b(thik|thek)\b/g, 'theek')
    .replace(/\b(kese)\b/g, 'kaise')
    .replace(/\b(quetion|qustion|qstn)\b/g, 'question')
    .replace(/\b(replye|repli|rply)\b/g, 'reply')
    .replace(/\b(tersting|tsting)\b/g, 'testing')
    .replace(/\b(ans|anshwer)\b/g, 'answer')
    .replace(/\b(sabal)\b/g, 'sawal')
    .replace(/\b(jabab)\b/g, 'jawab')
    .replace(/\b(bstso|btao|btado|btaiye)\b/g, 'batao')
    .replace(/\b(udks|usk)\b/g, 'uska')
    .replace(/\b(ara|arha|aara)\b/g, 'aaya')
    .replace(/\b(krdo|kro)\b/g, 'karo')
    .replace(/\b(krna)\b/g, 'karna')
    .replace(/\b(puche|pooche)\b/g, 'pooch');

/**
 * Safe recursive-descent arithmetic evaluator (no eval/Function).
 */
const safeEvaluateArithmetic = (exprText) => {
  const cleaned = exprText
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/(\d)\s*[xX]\s*(\d)/g, '$1*$2')
    .replace(/,/g, '')
    .replace(/\s+/g, '');

  if (!/^[0-9+\-*/%^().]+$/.test(cleaned) || cleaned.length > 80) {
    return null;
  }
  if (!/[0-9]/.test(cleaned) || !/[+\-*/%^]/.test(cleaned.replace(/^[-+]/, ''))) {
    return null;
  }

  let pos = 0;
  const parseExpr = () => {
    let val = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  };
  const parseTerm = () => {
    let val = parsePower();
    while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/' || cleaned[pos] === '%')) {
      const op = cleaned[pos++];
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('DIV_ZERO');
      }
      if (op === '*') val *= right;
      else if (op === '/') val /= right;
      else val %= right;
    }
    return val;
  };
  const parsePower = () => {
    let base = parseUnary();
    if (pos < cleaned.length && cleaned[pos] === '^') {
      pos++;
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  };
  const parseUnary = () => {
    if (cleaned[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (cleaned[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    if (cleaned[pos] === '(') {
      pos++;
      const val = parseExpr();
      if (cleaned[pos] !== ')') throw new Error('SYNTAX');
      pos++;
      return val;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) pos++;
    if (start === pos) throw new Error('SYNTAX');
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('NAN');
    return num;
  };

  try {
    const result = parseExpr();
    if (pos !== cleaned.length || !Number.isFinite(result)) return null;
    const rounded = Math.abs(result - Math.round(result)) < 1e-9 ? Math.round(result) : Number(result.toFixed(4));
    return { expression: cleaned, result: rounded };
  } catch (err) {
    if (err.message === 'DIV_ZERO') return { divisionByZero: true };
    return null;
  }
};

const trySolveMath = (rawMessage, lang) => {
  const text = rawMessage.trim();

  // 1. Multiplication tables: "table of 12", "12 ka table", "12 ka pahada"
  const tableMatch =
    text.match(/(?:table\s+of|pahada\s+of)\s+(\d{1,3})/i) ||
    text.match(/(\d{1,3})\s*(?:ka|ki)\s*(?:table|pahada)/i);
  if (tableMatch) {
    const n = Number(tableMatch[1]);
    if (n >= 1 && n <= 999) {
      const lines = Array.from({ length: 10 }, (_, i) => `${n} × ${i + 1} = ${n * (i + 1)}`).join('  |  ');
      return pickLang(lang, {
        hindi_script: `${n} का पहाड़ा:\n${lines}`,
        hinglish: `${n} ka Table:\n${lines}`,
        english: `Multiplication Table of ${n}:\n${lines}`
      });
    }
  }

  // 2. Square root: "sqrt(144)", "sqrt 144", "square root of 225", "√144"
  const sqrtMatch = text.match(/(?:sqrt\s*\(?\s*|square\s*root\s*(?:of)?\s*|√\s*)(\d+(?:\.\d+)?)\s*\)?/i);
  if (sqrtMatch) {
    const n = Number(sqrtMatch[1]);
    const r = Math.sqrt(n);
    const fmt = Number.isInteger(r) ? r : Number(r.toFixed(4));
    return pickLang(lang, {
      hindi_script: `√${n} (वर्गमूल) = ${fmt}`,
      hinglish: `√${n} ka square root = ${fmt}`,
      english: `The square root of ${n} (√${n}) is ${fmt}.`
    });
  }

  // 3. Percentage: "20% of 1500", "1500 ka 20%"
  const pctMatch =
    text.match(/(\d+(?:\.\d+)?)\s*%\s*(?:of|ka|ke)\s*(\d+(?:\.\d+)?)/i) ||
    text.match(/(\d+(?:\.\d+)?)\s*(?:ka|ke)\s*(\d+(?:\.\d+)?)\s*%/i);
  if (pctMatch) {
    const a = Number(pctMatch[1]);
    const b = Number(pctMatch[2]);
    const isSecondPct = /%/.test(pctMatch[0].slice(-2)) && !/%/.test(pctMatch[0].slice(0, pctMatch[1].length + 2));
    const pct = isSecondPct ? b : a;
    const base = isSecondPct ? a : b;
    const ans = Number(((pct / 100) * base).toFixed(4));
    return pickLang(lang, {
      hindi_script: `${base} का ${pct}% = ${ans.toLocaleString()}`,
      hinglish: `${base.toLocaleString()} ka ${pct}% = ${ans.toLocaleString()} hota hai.`,
      english: `${pct}% of ${base.toLocaleString()} = ${ans.toLocaleString()}.`
    });
  }

  // 4. Unit Conversion: km<->miles, kg<->g/lbs, c<->f, hours<->minutes, m<->cm/ft, gb<->mb
  const unitMatch = text.match(/(-?\d+(?:\.\d+)?)\s*(km|kilometer|kilometers|mile|miles|kg|kilogram|kilograms|g|gram|grams|lb|lbs|pound|pounds|c|celsius|f|fahrenheit|hr|hrs|hour|hours|min|mins|minute|minutes|m|meter|meters|cm|feet|ft|gb|mb)\s*(?:to|in|into|me|equals?)\s*(km|kilometer|kilometers|mile|miles|kg|kilogram|kilograms|g|gram|grams|lb|lbs|pound|pounds|c|celsius|f|fahrenheit|hr|hrs|hour|hours|min|mins|minute|minutes|sec|seconds|m|meter|meters|cm|feet|ft|gb|mb)\b/i);
  if (unitMatch) {
    const val = Number(unitMatch[1]);
    const from = unitMatch[2].toLowerCase().replace(/s$/, '').replace('kilometer', 'km').replace('kilogram', 'kg').replace('gram', 'g').replace('pound', 'lb').replace('lbs', 'lb').replace('celsius', 'c').replace('fahrenheit', 'f').replace('hour', 'hr').replace('hrs', 'hr').replace('minute', 'min').replace('mins', 'min').replace('meter', 'm').replace('feet', 'ft');
    const to = unitMatch[3].toLowerCase().replace(/s$/, '').replace('kilometer', 'km').replace('kilogram', 'kg').replace('gram', 'g').replace('pound', 'lb').replace('lbs', 'lb').replace('celsius', 'c').replace('fahrenheit', 'f').replace('hour', 'hr').replace('hrs', 'hr').replace('minute', 'min').replace('mins', 'min').replace('second', 'sec').replace('meter', 'm').replace('feet', 'ft');
    let out = null;
    const convMap = {
      'km->mile': (v) => v * 0.621371,
      'mile->km': (v) => v * 1.60934,
      'km->m': (v) => v * 1000,
      'm->km': (v) => v / 1000,
      'm->cm': (v) => v * 100,
      'cm->m': (v) => v / 100,
      'ft->cm': (v) => v * 30.48,
      'kg->g': (v) => v * 1000,
      'g->kg': (v) => v / 1000,
      'kg->lb': (v) => v * 2.20462,
      'lb->kg': (v) => v * 0.453592,
      'c->f': (v) => (v * 9) / 5 + 32,
      'f->c': (v) => ((v - 32) * 5) / 9,
      'hr->min': (v) => v * 60,
      'min->hr': (v) => v / 60,
      'min->sec': (v) => v * 60,
      'hr->sec': (v) => v * 3600,
      'gb->mb': (v) => v * 1024,
      'mb->gb': (v) => v / 1024
    };
    const fn = convMap[`${from}->${to}`];
    if (fn) {
      out = Number(fn(val).toFixed(4));
      return pickLang(lang, {
        hindi_script: `रूपांतरण: ${val} ${from.toUpperCase()} = **${out.toLocaleString()} ${to.toUpperCase()}**`,
        hinglish: `${val} ${from.toUpperCase()} = **${out.toLocaleString()} ${to.toUpperCase()}** hota hai.`,
        english: `Conversion: ${val} ${from.toUpperCase()} = **${out.toLocaleString()} ${to.toUpperCase()}**.`
      });
    }
  }

  // 5. Number comparison: "5 < 10", "is 12 > 8"
  const cmpMatch = text.match(/(-?\d+(?:\.\d+)?)\s*(<=|>=|<|>|==)\s*(-?\d+(?:\.\d+)?)/);
  if (cmpMatch) {
    const l = Number(cmpMatch[1]);
    const op = cmpMatch[2];
    const r = Number(cmpMatch[3]);
    const truth =
      op === '<' ? l < r : op === '>' ? l > r : op === '<=' ? l <= r : op === '>=' ? l >= r : l === r;
    return pickLang(lang, {
      hindi_script: `${l} ${op} ${r} कथन ${truth ? 'सही (True)' : 'गलत (False)'} है।`,
      hinglish: `Haan/Nahi check: "${l} ${op} ${r}" statement ${truth ? 'TRUE (sahi)' : 'FALSE (galat)'} hai.`,
      english: `"${l} ${op} ${r}" evaluates to ${truth ? 'TRUE' : 'FALSE'}.`
    });
  }

  // 5. Embedded or standalone arithmetic expression (ignore dates/phones like 2026-2027 or 08:00)
  if (!/202\d\s*-\s*202\d|\+\d{1,3}\s*\(?\d{3}\)?/.test(text)) {
    const exprCandidate = text.match(/(?:[-+]?\d+(?:\.\d+)?|\()\s*(?:\s*[+\-*/×÷%^]\s*(?:[-+]?\d+(?:\.\d+)?|\(|\)))+/);
    if (exprCandidate) {
      const evaluated = safeEvaluateArithmetic(exprCandidate[0]);
      if (evaluated?.divisionByZero) {
        return pickLang(lang, {
          hindi_script: `गणित नियम के अनुसार किसी भी संख्या को शून्य (0) से विभाजित (divide) नहीं किया जा सकता।`,
          hinglish: `Maths ke rule ke mutabiq kisi bhi number ko 0 se divide nahi kiya ja sakta (Undefined).`,
          english: `Division by zero is undefined in mathematics.`
        });
      }
      if (evaluated && evaluated.result !== undefined) {
        return pickLang(lang, {
          hindi_script: `गणना परिणाम: ${evaluated.expression} = ${evaluated.result.toLocaleString()}`,
          hinglish: `Answer: ${evaluated.expression} = ${evaluated.result.toLocaleString()} hota hai.`,
          english: `Calculation result: ${evaluated.expression} = ${evaluated.result.toLocaleString()}.`
        });
      }
    }
  }

  return null;
};

/**
 * Built-in Academic Study & General Knowledge Encyclopedia (zero-latency).
 */
const WORLD_CAPITALS = {
  india: 'New Delhi',
  bharat: 'New Delhi',
  thailand: 'Bangkok',
  usa: 'Washington, D.C.',
  america: 'Washington, D.C.',
  'united states': 'Washington, D.C.',
  uk: 'London',
  britain: 'London',
  england: 'London',
  'united kingdom': 'London',
  japan: 'Tokyo',
  france: 'Paris',
  germany: 'Berlin',
  china: 'Beijing',
  russia: 'Moscow',
  australia: 'Canberra',
  canada: 'Ottawa',
  uae: 'Abu Dhabi',
  'saudi arabia': 'Riyadh',
  pakistan: 'Islamabad',
  bangladesh: 'Dhaka',
  nepal: 'Kathmandu',
  'sri lanka': 'Sri Jayawardenepura Kotte / Colombo',
  italy: 'Rome',
  spain: 'Madrid',
  brazil: 'Brasília',
  singapore: 'Singapore',
  'south korea': 'Seoul',
  egypt: 'Cairo',
  turkey: 'Ankara'
};

const tryCapitalLookup = (rawMessage, lang) => {
  if (!/\b(capital|rajdhani|राजधानी)\b/i.test(rawMessage)) return null;
  const lower = rawMessage.toLowerCase();
  for (const [country, cap] of Object.entries(WORLD_CAPITALS)) {
    if (new RegExp(`\\b${escapeRegex(country)}\\b`, 'i').test(lower)) {
      const displayCountry = country.replace(/\b\w/g, (c) => c.toUpperCase());
      return pickLang(lang, {
        hindi_script: `${displayCountry} की राजधानी **${cap}** है।`,
        hinglish: `${displayCountry} ki capital (rajdhani) **${cap}** hai.`,
        english: `The capital of ${displayCountry} is **${cap}**.`
      });
    }
  }
  return null;
};

const KNOWLEDGE_BASE = [
  {
    patterns: [/photosynthesis|प्रकाश\s*संश्लेषण/i],
    english: `**Photosynthesis** is the process by which green plants convert sunlight, carbon dioxide (CO₂), and water (H₂O) into glucose and oxygen (O₂) using chlorophyll.\nFormula: 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂.`,
    hinglish: `**Photosynthesis** wo process hai jisse hare paudhe (green plants) sunlight, carbon dioxide (CO₂) aur paani (H₂O) ki madad se chlorophyll ke andar glucose banate hain aur oxygen (O₂) chhodte hain.\nFormula: 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂.`,
    hindi_script: `**प्रकाश संश्लेषण (Photosynthesis)** वह प्रक्रिया है जिसके द्वारा हरे पौधे सूर्य के प्रकाश, कार्बन डाइऑक्साइड (CO₂) और जल (H₂O) से ग्लूकोज बनाते हैं और ऑक्सीजन (O₂) मुक्त करते हैं।`
  },
  {
    patterns: [/newton|law(?:s)? of motion|न्यून?टन/i],
    english: `**Newton's Three Laws of Motion:**\n1. **First Law (Inertia):** An object stays at rest or in uniform motion unless acted upon by an external force.\n2. **Second Law:** Force equals mass times acceleration (F = m × a).\n3. **Third Law:** For every action, there is an equal and opposite reaction.`,
    hinglish: `**Newton ke 3 Laws of Motion:**\n1. **First Law (Inertia):** Koi bhi cheez rest ya uniform motion me tab tak rehti hai jab tak uspar external force na lage.\n2. **Second Law:** Force = Mass × Acceleration (F = m × a).\n3. **Third Law:** Har action ka barabar aur opposite reaction hota hai.`
  },
  {
    patterns: [/gravity|gravitational|गुरुत्वाकर्षण/i],
    english: `**Gravity** is the natural force of attraction between masses. On Earth, acceleration due to gravity is approximately g = 9.8 m/s² (Universal Law: F = G × m₁m₂ / r²).`,
    hinglish: `**Gravity (Gurutvakarshan)** wo natural force hai jo kisi bhi do mass wali cheezon ko aapas me kheenchti hai. Prithvi (Earth) par gravity lagbhag g = 9.8 m/s² hoti hai.`
  },
  {
    patterns: [/pythagoras|pythagorean|पाइथागोरस/i],
    english: `**Pythagoras Theorem** applies to right-angled triangles: a² + b² = c², where c is the hypotenuse (longest side opposite the 90° angle) and a, b are the other two sides.`,
    hinglish: `**Pythagoras Theorem** right-angled triangle par lagu hoti hai: a² + b² = c², jahan c hypotenuse (90° ke samne wali sabse lambi side) hai aur a, b base aur height hain.`
  },
  {
    patterns: [/\bohm\b|v\s*=\s*ir|resistance|विद्युत/i],
    english: `**Ohm's Law:** Electric current through a conductor is directly proportional to voltage across two points at constant temperature: V = I × R (Voltage = Current × Resistance).`,
    hinglish: `**Ohm's Law:** Kisi conductor me behne wala current voltage ke directly proportional hota hai: V = I × R (Voltage = Current × Resistance).`
  },
  {
    patterns: [/water\s*formula|h2o|formula\s*of\s*water|paani\s*ka\s*formula/i],
    english: `The chemical formula of water is **H₂O** — each molecule consists of 2 Hydrogen atoms covalently bonded to 1 Oxygen atom.`,
    hinglish: `Paani (Water) ka chemical formula **H₂O** hai — ek molecule me 2 Hydrogen atoms aur 1 Oxygen atom hota hai.`
  },
  {
    patterns: [/solar\s*system|planets|सौर\s*मंडल|ग्रह/i],
    english: `**The Solar System** has 8 planets orbiting the Sun: **Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, and Neptune**. Jupiter is the largest; Mercury is closest to the Sun.`,
    hinglish: `**Solar System** me Suraj ke chaaron taraf **8 planets** ghoomte hain: **Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, aur Neptune**. Jupiter sabse bada planet hai aur Mercury Suraj ke sabse kareeb hai.`
  },
  {
    patterns: [/\batom\b|proton|neutron|electron|परमाणु/i],
    english: `An **Atom** is the smallest unit of matter retaining chemical properties. It has a nucleus of **Protons (+)** and **Neutrons (0)** surrounded by orbiting **Electrons (-)**.`,
    hinglish: `**Atom** matter ki sabse chhoti unit hai. Iske center (nucleus) me positive **Protons (+)** aur neutral **Neutrons (0)** hote hain, aur bahar negative **Electrons (-)** chakkar lagate hain.`
  },
  {
    patterns: [/cell|mitochondria|कोशिका/i],
    english: `A **Cell** is the basic unit of life. **Mitochondria** are called the "powerhouse of the cell" because they produce ATP energy during respiration.`,
    hinglish: `**Cell** har living organism ki basic unit hai. **Mitochondria** ko "powerhouse of the cell" kaha jata hai kyunki yeh ATP energy banata hai.`
  },
  {
    patterns: [/acid|base|ph\s*scale|अम्ल|क्षार/i],
    english: `**Acids & Bases (pH 0–14):**\n• pH < 7: Acidic (sour, turns blue litmus red)\n• pH = 7: Neutral (pure water)\n• pH > 7: Basic/Alkaline (soapy, turns red litmus blue)`,
    hinglish: `**Acids & Bases (pH Scale 0–14):**\n• pH < 7: Acid (khatta, blue litmus ko red karta hai)\n• pH = 7: Neutral (shuddh paani)\n• pH > 7: Base (soapy, red litmus ko blue karta hai)`
  },
  {
    patterns: [/quadratic|द्विघात/i],
    english: `**Quadratic Formula** for ax² + bx + c = 0:\nx = (-b ± √(b² - 4ac)) / (2a), where D = b² - 4ac is the discriminant.`,
    hinglish: `**Quadratic Formula** (ax² + bx + c = 0 ke liye):\nx = (-b ± √(b² - 4ac)) / (2a), jahan D = b² - 4ac discriminant hota hai.`
  },
  {
    patterns: [/area\s*(?:and|&)?\s*perimeter|circle\s*area|rectangle\s*area|क्षेत्रफल/i],
    english: `**Key Mensuration Formulas:**\n• Rectangle: Area = l × w, Perimeter = 2(l + w)\n• Square: Area = a², Perimeter = 4a\n• Triangle: Area = ½ × base × height\n• Circle: Area = πr², Circumference = 2πr`,
    hinglish: `**Area & Perimeter Formulas:**\n• Rectangle: Area = l × w, Perimeter = 2(l + w)\n• Square: Area = a², Perimeter = 4a\n• Triangle: Area = ½ × base × height\n• Circle: Area = πr², Circumference = 2πr`
  },
  {
    patterns: [/simple\s*interest|compound\s*interest|साधारण\s*ब्याज/i],
    english: `**Interest Formulas:**\n• **Simple Interest:** SI = (P × R × T) / 100\n• **Compound Interest:** A = P(1 + R/100)ⁿ, CI = A - P`,
    hinglish: `**Simple & Compound Interest:**\n• **Simple Interest (SI):** (P × R × T) / 100\n• **Compound Interest:** A = P(1 + R/100)ⁿ, CI = A - P`
  },
  {
    patterns: [/trigonometry|\bsin\b|\bcos\b|\btan\b|त्रिकोणमिति/i],
    english: `**Trigonometry Basics:** sinθ = P/H, cosθ = B/H, tanθ = P/B. Key identity: sin²θ + cos²θ = 1.`,
    hinglish: `**Trigonometry Formulas:** sinθ = P/H, cosθ = B/H, tanθ = P/B. Main identity: sin²θ + cos²θ = 1.`
  },
  {
    patterns: [/\bhtml\b|<div|<p>|css|javascript|\breact\b|\bpython\b|mongodb|sql|coding|programming/i],
    english: `**Web & Computer Programming Summary:**\n• **HTML** defines webpage structure (e.g., \`<div>\` is a generic container block element).\n• **CSS** controls visual layout, colors, and responsive styling.\n• **JavaScript / React** powers interactive UI logic & state.\n• **Python** is widely used for AI, data science, and automation.\n• **SQL / MongoDB** store structured (tables) vs document (JSON) data.`,
    hinglish: `**Coding & Web Tech Summary:**\n• **HTML** webpage ka structure banata hai (jaise \`<div>\` ek container block tag hota hai).\n• **CSS** design, colors aur layout handle karta hai.\n• **JavaScript / React** interactive frontend logic chalata hai.\n• **Python** AI, scripting aur backend me use hota hai.\n• **MongoDB / SQL** database data store karne ke liye use hote hain.`
  },
  {
    patterns: [/\bcpu\b|\bram\b|\brom\b|operating\s*system|\bhttp\b|\bapi\b|binary/i],
    english: `**Computer Fundamentals:**\n• **CPU** (Central Processing Unit) executes instructions (the "brain" of a computer).\n• **RAM** is fast temporary volatile memory while programs run; **ROM** holds permanent startup firmware.\n• **API** lets applications exchange structured data (usually JSON over HTTP).`,
    hinglish: `**Computer Basics:**\n• **CPU** computer ka brain hai jo instructions process karta hai.\n• **RAM** temporary fast memory hai jo apps chalte waqt use hoti hai; **ROM** permanent boot memory hai.\n• **API** do software/servers ko aapas me data exchange karne deti hai.`
  },
  {
    patterns: [/tense|parts\s*of\s*speech|noun|pronoun|verb|adjective|grammar/i],
    english: `**English Grammar Quick Guide:**\n• **Tenses:** 3 main times — **Present** (now), **Past** (before), **Future** (later), each with Simple, Continuous, Perfect, and Perfect Continuous forms.\n• **Parts of Speech:** Noun (name), Pronoun (replaces noun), Verb (action), Adjective (describes noun), Adverb (describes verb), Preposition, Conjunction, Interjection.`,
    hinglish: `**English Grammar Quick Guide:**\n• **Tenses** 3 types ke hote hain: **Present** (abhi), **Past** (beeta kal), **Future** (aane wala kal) — har ek me Simple, Continuous, Perfect, Perfect Continuous hota hai.\n• **Parts of Speech:** Noun (naam), Pronoun (sarvnaam), Verb (kriya), Adjective (visheshan), Adverb, Preposition, Conjunction.`
  },
  {
    patterns: [/study\s*tips|exam\s*prep|padhai\s*kaise|focus|memorize|concentrate/i],
    english: `**Effective Study & Exam Tips:**\n1. Use **Pomodoro blocks** (25 mins focused study + 5 mins break).\n2. Practice active recall & previous papers rather than passive re-reading.\n3. Teach concepts aloud or write summary bullet notes.\n4. Sleep 7–8 hours before exams for strong memory consolidation.`,
    hinglish: `**Smart Padhai & Exam Preparation Tips:**\n1. **Pomodoro Technique** use karein (25 min full focus study + 5 min break).\n2. Sirf reading ki jagah likh kar practice aur previous test questions solve karein.\n3. Mushkil topics ko chhote daily targets me divide karein.\n4. Exam se pehle 7–8 ghante ki poori neend lein.`
  },
  {
    patterns: [/capital\s*of\s*india|continents|oceans|constitution|independence\s*day|republic\s*day/i],
    english: `**General Knowledge Highlights:**\n• **Capital of India:** New Delhi | **Independence Day:** 15 August | **Republic Day:** 26 January.\n• **7 Continents:** Asia, Africa, North America, South America, Antarctica, Europe, Australia.\n• **5 Oceans:** Pacific (largest), Atlantic, Indian, Southern, Arctic.`,
    hinglish: `**General Knowledge:**\n• **India ki Capital:** New Delhi | **Independence Day:** 15 August | **Republic Day:** 26 January.\n• **7 Continents:** Asia, Africa, North America, South America, Antarctica, Europe, Australia.\n• **5 Oceans:** Pacific, Atlantic, Indian, Southern, Arctic.`
  },
  {
    patterns: [/\bjoke\b|chutkula|hansao|funny/i],
    english: `Here's a quick school joke: Why was the math book so stressed? Because it had way too many problems! 😄`,
    hinglish: `Ek mazedaar school joke: Maths ki book hamesha udaas kyun rehti hai? Kyunki uske paas pehle se hi bahut saari "problems" hoti hain! 😄`
  },
  {
    patterns: [/\bquote\b|motivat|prerna|suvichar/i],
    english: `"Education is the most powerful weapon which you can use to change the world." — Nelson Mandela. Keep learning step by step every day!`,
    hinglish: `"Koshish karne walon ki kabhi haar nahi hoti!" Har roz thoda seekhna aapko bada badlav laane ki taaqat deta hai.`
  }
];

const tryTemplateReply = (norm, lang, senderUser, schoolName) => {
  const isDocRequest = /\b(application|letter|format|template|likh|likho|draft|write)\b/i.test(norm);
  if (!isDocRequest) return null;

  const userName = senderUser?.name || '[Your Name]';

  if (/tc|transfer\s*certificate|leaving\s*certificate/i.test(norm)) {
    return pickLang(lang, {
      hindi_script: `स्थानांतरण प्रमाणपत्र (TC) हेतु आवेदन प्रारूप:\n\nसेवा में,\nप्रधानाचार्य महोदय,\n${schoolName}\nविषय: टी.सी. (Transfer Certificate) जारी करने हेतु प्रार्थना पत्र।\nमहोदय,\nसविनय निवेदन है कि मुझे पारिवारिक कारणों से शहर बदलना पड़ रहा है। अतः कृपया मुझे मेरा ट्रांसफर सर्टिफिकेट जारी करने की कृपा करें।\nभवदीय,\n${userName}`,
      hinglish: `TC (Transfer Certificate) Application Format:\n\nTo,\nThe Principal,\n${schoolName}\n\nSubject: Application for Transfer Certificate (TC)\n\nRespected Sir/Madam,\nI am a student at ${schoolName}. Due to relocation/further studies, I kindly request you to issue my Transfer Certificate at the earliest.\n\nThanking you,\nYours obediently,\n${userName}`,
      english: `Transfer Certificate (TC) Request Letter:\n\nTo,\nThe Principal,\n${schoolName}\n\nSubject: Request for Issuance of Transfer Certificate\n\nRespected Sir/Madam,\nI respectfully request the issuance of my Transfer Certificate as our family is relocating. Kindly clear all records and issue my TC at your earliest convenience.\n\nSincerely,\n${userName}`
    });
  }

  if (/fee\s*concession|maaf|scholarship/i.test(norm)) {
    return pickLang(lang, {
      hinglish: `Fee Concession Application Format:\n\nTo,\nThe Principal,\n${schoolName}\n\nSubject: Application for Fee Concession\n\nRespected Sir/Madam,\nI kindly request a tuition fee concession for the current academic term due to financial constraints in my family. I assure you of my dedicated academic performance and regular attendance.\n\nYours sincerely,\n${userName}`,
      english: `Fee Concession Letter Template:\n\nTo,\nThe Principal,\n${schoolName}\n\nSubject: Application for Tuition Fee Concession\n\nRespected Sir/Madam,\nI respectfully request consideration for a fee concession for the current academic session due to financial circumstances. I remain committed to maintaining strong grades and discipline.\n\nSincerely,\n${userName}`
    });
  }

  if (/leave|chhutti|sick|absent|bimari|ill|fever/i.test(norm)) {
    return pickLang(lang, {
      hindi_script: `अवकाश (छुट्टी) प्रार्थना पत्र:\n\nसेवा में,\nप्रधानाचार्य महोदय,\n${schoolName}\nविषय: दो दिन के अवकाश हेतु आवेदन पत्र।\nमहोदय,\nसविनय निवेदन है कि मुझे अचानक तेज बुखार आ जाने के कारण मैं विद्यालय आने में असमर्थ हूँ। कृपया मुझे 2 दिनों का अवकाश प्रदान करें।\nधन्यवाद सहित,\n${userName}`,
      hinglish: `Leave Application Format (Ready to Copy):\n\nTo,\nThe Principal / Class Teacher,\n${schoolName}\n\nSubject: Application for 2 Days Leave\n\nRespected Sir/Madam,\nRespectfully, I am unable to attend classes for 2 days due to fever/urgent personal work. Kindly grant me leave for these days. I will cover all missed classwork.\n\nThanking you,\n${userName}`,
      english: `Formal Leave Application Template:\n\nTo,\nThe Principal / Class Teacher,\n${schoolName}\n\nSubject: Request for Leave of Absence\n\nRespected Sir/Madam,\nI kindly request leave for [Date(s)] due to health/personal reasons. I will ensure all missed assignments and notes are completed promptly upon return.\n\nSincerely,\n${userName}`
    });
  }

  return null;
};

const tryDateTimeReply = (norm, rawLower, lang) => {
  const asksCurrentDateOrDay =
    /\b(aaj\s*(kya\s*)?(date|tarikh|din)|today'?s?\s*date|current\s*date|what\s*day\s*is\s*(it|today)|aaj\s*kaun\s*sa\s*din|abhi\s*time\s*kya|what\s*time\s*is\s*it|current\s*time)\b/i.test(
      rawLower
    ) && !/exam|holiday|school\s*timing|chhutti\s*kab/i.test(norm);

  if (!asksCurrentDateOrDay) return null;

  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const isSun = now.getDay() === 0;

  return pickLang(lang, {
    hindi_script: `आज ${dateStr} है और समय ${timeStr} है। ${isSun ? 'आज रविवार है (विद्यालय अवकाश)।' : 'आज विद्यालय कार्यदिवस है।'}`,
    hinglish: `Aaj **${dateStr}** hai aur abhi time **${timeStr}** ho raha hai. ${isSun ? 'Aaj Sunday hai, isliye campus band hai.' : 'Aaj regular working day hai.'}`,
    english: `Today is **${dateStr}** (Current time: **${timeStr}**). ${isSun ? 'Campus is closed today for Sunday.' : 'Today is an active campus day.'}`
  });
};

const tryKnowledgeReply = (rawMessage, lang) => {
  const cap = tryCapitalLookup(rawMessage, lang);
  if (cap) return cap;
  for (const item of KNOWLEDGE_BASE) {
    if (item.patterns.some((rx) => rx.test(rawMessage))) {
      return pickLang(lang, item);
    }
  }
  return null;
};

const WIKI_STOP_WORDS = new Set([
  'what', 'is', 'the', 'a', 'an', 'who', 'was', 'were', 'where', 'when', 'why', 'how',
  'explain', 'define', 'tell', 'me', 'about', 'please', 'pls', 'plz', 'can', 'you', 'give', 'details',
  'kya', 'hota', 'hoti', 'hote', 'hai', 'hain', 'ho', 'tha', 'thi', 'the', 'kaun', 'kon', 'kisne', 'kisko', 'kiska', 'kiski', 'kisi', 'koi',
  'kab', 'kahan', 'kidhar', 'batao', 'btado', 'bstso', 'bata', 'bataiye', 'samjhao', 'yaar', 'bhai', 'bhaii', 'yrr',
  'ke', 'baare', 'bare', 'mein', 'me', 'ka', 'ki', 'ko', 'se', 'aur', 'par', 'kuch', 'ek', 'to', 'toh',
  'banwaya', 'banaya', 'banayi', 'likha', 'likho', 'chalata', 'chalta', 'rehta', 'rehti',
  'karna', 'kiya', 'karne', 'wala', 'wali', 'wale', 'liye', 'matlab', 'meaning', 'mujhe', 'muje',
  'din', 'aya', 'aaya', 'aayi', 'aye', 'ara', 'arha', 'gaya', 'aa', 'rha', 'raha', 'rahi', 'rahe', 'ye', 'yeh', 'woh', 'wo',
  'hm', 'hum', 'tum', 'aap', 'iska', 'iski', 'iske', 'uska', 'uski', 'uske', 'udks', 'usk', 'unka', 'unki',
  'abhi', 'ab', 'kyu', 'kyun', 'nahi', 'nhi', 'na', 'mat', 'chuta', 'chhuta', 'chuts', 'paper', 'papers',
  'kitne', 'kitna', 'kitni', 'kinti', 'dera', 'derha', 'kar', 'do', 'diya', 'sahi', 'reply', 'answer', 'jawab', 'sawal', 'question'
]);

const HINGLISH_TOPIC_HINTS = {
  bharat: 'India',
  hindustan: 'India',
  rajdhani: 'capital',
  pradhanmantri: 'prime minister',
  rashtrapati: 'president',
  itihaas: 'history',
  vigyan: 'science',
  bhugol: 'geography',
  ganit: 'mathematics',
  surya: 'Sun',
  chand: 'Moon',
  prithvi: 'Earth',
  bijli: 'electricity',
  paani: 'water'
};

const SCHOOL_DOMAIN_GUARD_RX =
  /\b(school|student|students|teacher|teachers|faculty|class|roll|admission|fee|fees|attendance|absent|present|homework|exam|exams|paper|papers|test|tests|marks|result|results|notice|notices|bus|route|driver|parent|parents|guardian|bacche|baccha|bachha|bachhe|padhta|padhai|sir|mam|madam|principal|academy|portal|schoolsphere|salary|payroll|chhuta|chuta|chhutti|holiday)\b/i;

const tryGeneralWebKnowledge = async (cleanMessage, lang) => {
  if (!cleanMessage || cleanMessage.length < 3) return null;
  if (/^(xyz|abc|test|testing|ok|hmm|hello|hi)$/i.test(cleanMessage.trim())) return null;
  if (SCHOOL_DOMAIN_GUARD_RX.test(cleanMessage)) return null;

  const words = cleanMessage
    .replace(/[?!.,;:'"()[\]{}]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !WIKI_STOP_WORDS.has(w.toLowerCase()))
    .map((w) => HINGLISH_TOPIC_HINTS[w.toLowerCase()] || w);

  const searchTopic = words.join(' ').trim();
  if (searchTopic.length < 3 || /^(xyz|abc|test)$/i.test(searchTopic)) return null;

  const hasPronounNoise = /\b(uska|uski|uske|udks|usk|usko|isko|iske|woh|wo|ye|yeh|nhi|nahi|chuta|chhuta|chuts|ara|arha|koi)\b/i.test(
    cleanMessage
  );
  const hasEncyclopediaCue = /\b(who|what|where|when|explain|define|history|capital|meaning|tell\s*me|kisne|kya\s*(?:hota|hoti|hai)|kaun\s*(?:tha|thi|the|hai)|baare\s*me|about)\b/i.test(
    cleanMessage
  );
  if (hasPronounNoise && !hasEncyclopediaCue) return null;
  if (words.length > 4 && !hasEncyclopediaCue) return null;

  const wikiHost = lang === 'hindi_script' ? 'hi.wikipedia.org' : 'en.wikipedia.org';
  const fetchWikiSummary = async (host, query) => {
    const url = `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=1&prop=extracts&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SchoolSpherePortal/1.0 (https://schoolsphere.com)' },
      signal: AbortSignal.timeout(3500)
    });
    if (res.ok) {
      const data = await res.json();
      const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
      const page = pages[0];
      if (page?.extract && page.extract.trim().length >= 25) {
        return { title: page.title, extract: page.extract.trim() };
      }
    }
    const slug = query.trim().replace(/\s+/g, '_');
    const restRes = await fetch(`https://${host}/api/rest_v1/page/summary/${encodeURIComponent(slug)}`, {
      headers: { 'User-Agent': 'SchoolSpherePortal/1.0 (https://schoolsphere.com)' },
      signal: AbortSignal.timeout(3000)
    });
    if (!restRes.ok) return null;
    const restData = await restRes.json();
    if (!restData?.extract || restData.extract.trim().length < 25) return null;
    return { title: restData.title, extract: restData.extract.trim() };
  };

  try {
    let hit = await fetchWikiSummary(wikiHost, searchTopic);
    if (!hit && words.length > 2) {
      hit = await fetchWikiSummary(wikiHost, words.slice(0, 2).join(' '));
    }
    if (!hit && wikiHost !== 'en.wikipedia.org') {
      hit = await fetchWikiSummary('en.wikipedia.org', searchTopic);
    }
    if (!hit) return null;

    // Relevance check: ensure at least one core query keyword (>=3 chars) actually matches hit title or extract
    const haystack = `${hit.title} ${hit.extract}`.toLowerCase();
    const meaningfulTerms = words.filter((w) => w.length >= 3);
    if (meaningfulTerms.length > 0 && !meaningfulTerms.some((t) => haystack.includes(t.toLowerCase()))) {
      return null;
    }

    return pickLang(lang, {
      hindi_script: `**${hit.title}:**\n${hit.extract}`,
      hinglish: `**${hit.title}** ke baare me:\n${hit.extract}`,
      english: `**${hit.title}:**\n${hit.extract}`
    });
  } catch {
    return null;
  }
};

/**
 * Computes accurate working-day attendance metrics up to today (excluding Weekends/Holidays/Future rows).
 */
const computeWorkingAttendanceStats = (recs = []) => {
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const todayEnd = new Date(now);
  todayEnd.setHours(23, 59, 59, 999);

  const sortedDesc = [...recs].sort((a, b) => new Date(b.date) - new Date(a.date));
  const upToToday = sortedDesc.filter((r) => new Date(r.date) <= todayEnd);
  const baseSet = upToToday.length > 0 ? upToToday : sortedDesc;

  const workingRecs = baseSet.filter(
    (r) => !r.isWeekend && r.status !== 'Weekend' && r.status !== 'Holiday'
  );

  const present = workingRecs.filter((a) => a.status === 'Present').length;
  const late = workingRecs.filter((a) => a.status === 'Late').length;
  const absent = workingRecs.filter((a) => a.status === 'Absent').length;
  const workingTotal = present + late + absent;
  const pct = workingTotal > 0 ? Math.round(((present + late) / workingTotal) * 100) : null;

  const todayRec = sortedDesc.find((r) => new Date(r.date).toISOString().slice(0, 10) === todayStr) || null;
  const latestWorkingRec = workingRecs[0] || null;
  const lastPresentRec = workingRecs.find((a) => a.status === 'Present' || a.status === 'Late') || null;
  const lastAbsentRec = workingRecs.find((a) => a.status === 'Absent') || null;

  let consecutiveAbsent = 0;
  for (const r of workingRecs) {
    if (r.status === 'Absent') consecutiveAbsent += 1;
    else break;
  }

  return {
    workingTotal,
    present,
    late,
    absent,
    pct,
    todayRec,
    latestWorkingRec,
    lastPresentRec,
    lastAbsentRec,
    consecutiveAbsent
  };
};

const matchStudentByName = (list, lowerMsg) =>
  list.find((s) => s.name && lowerMsg.includes(s.name.toLowerCase())) ||
  list.find((s) => {
    const first = (s.name || '').trim().split(/\s+/)[0]?.toLowerCase();
    return first && first.length >= 3 && new RegExp(`\\b${escapeRegex(first)}\\b`, 'i').test(lowerMsg);
  }) ||
  null;

const resolveStudentFromHistory = (list, historyContext = '') => {
  if (!historyContext || !list?.length) return null;
  const lines = String(historyContext).split('\n').reverse();
  for (const line of lines) {
    const hit = matchStudentByName(list, line.toLowerCase());
    if (hit) return hit;
  }
  return null;
};

const FOLLOWUP_PRONOUN_RX =
  /\b(uska|uski|uske|udks|usk|unka|unki|unke|wo|woh|he|she|his|her|him|that\s*student)\b/i;

/**
 * Resolve students visible to senderUser respecting RBAC strictly, with multi-turn follow-up support.
 */
const resolveAuthorizedStudents = async (senderUser, rawMessage, historyContext = '') => {
  const role = senderUser?.role;
  const lower = (rawMessage || '').toLowerCase();

  if (role === 'student') {
    const safeName = escapeRegex((senderUser.name || '').trim());
    const [student, allStudents] = await Promise.all([
      Student.findOne({
        $or: [
          { userId: senderUser._id },
          { email: (senderUser.email || '').toLowerCase() },
          ...(safeName ? [{ name: new RegExp('^' + safeName + '$', 'i') }] : [])
        ]
      })
        .populate('routeId', 'routeName vehicleNumber driverName driverPhone pickupPoints')
        .lean()
        .catch(() => null),
      Student.find({}).select('name _id').lean().catch(() => [])
    ]);
    const mentionedAny = matchStudentByName(allStudents, lower);
    const unauthorizedStudentMention =
      mentionedAny && (!student || mentionedAny._id.toString() !== student._id.toString()) ? mentionedAny : null;

    const selfMention =
      student &&
      (Boolean(matchStudentByName([student], lower)) ||
        /\b(meri\s*detail|mere\s*baare|my\s*profile|my\s*info|who\s*am\s*i|mera\s*roll|my\s*roll|mera\s*class|my\s*class|mera\s*admission|mera\s*address|meri\s*profile)\b/i.test(
          lower
        ));

    return {
      targetStudents: student ? [student] : [],
      matchedChild: selfMention && !unauthorizedStudentMention ? student : null,
      unauthorizedStudentMention
    };
  }

  if (role === 'parent') {
    const [children, allStudents] = await Promise.all([
      Student.find({
        $or: [{ parentIds: senderUser._id }, ...(senderUser.email ? [{ email: senderUser.email }] : [])]
      })
        .populate('routeId', 'routeName vehicleNumber driverName driverPhone pickupPoints')
        .lean()
        .catch(() => []),
      Student.find({}).select('name _id').lean().catch(() => [])
    ]);

    let matched = matchStudentByName(children, lower);
    const mentionedAny = matchStudentByName(allStudents, lower);
    const childIds = new Set(children.map((c) => c._id.toString()));
    const unauthorizedStudentMention =
      mentionedAny && !childIds.has(mentionedAny._id.toString()) ? mentionedAny : null;

    if (!matched && !unauthorizedStudentMention && FOLLOWUP_PRONOUN_RX.test(lower)) {
      matched = resolveStudentFromHistory(children, historyContext);
    }

    return { targetStudents: children, matchedChild: matched, unauthorizedStudentMention };
  }

  if (STAFF_ROLES.has(role)) {
    const allStudents = await Student.find({})
      .select('name studentId admissionNumber classGrade section rollNumber routeId status phone email address gender dateOfBirth parentIds')
      .populate('routeId', 'routeName vehicleNumber driverName driverPhone pickupPoints')
      .populate('parentIds', 'name phone email')
      .lean()
      .catch(() => []);

    let matched = matchStudentByName(allStudents, lower);
    if (!matched && FOLLOWUP_PRONOUN_RX.test(lower)) {
      matched = resolveStudentFromHistory(allStudents, historyContext);
    }

    return {
      targetStudents: matched ? [matched] : [],
      matchedChild: matched,
      totalStudentCount: allStudents.length,
      allStudents,
      unauthorizedStudentMention: null
    };
  }

  return { targetStudents: [], matchedChild: null, unauthorizedStudentMention: null };
};

const buildLiveSchoolContextForLLM = async ({ senderUser, primaryStudent, totalStudentCount, schoolName, academicYear, phone, email, address }) => {
  const blocks = [
    `School: ${schoolName} (${academicYear})`,
    `Timings: Mon-Fri 08:00 AM - 02:30 PM, Sat Office 09:00 AM - 01:00 PM, Sun Closed.`,
    `Contact: ${phone} | ${email} | ${address}`
  ];

  const [teachers, notices, routes] = await Promise.all([
    Teacher.find({}).select('name department subjects assignedClasses status').limit(8).lean().catch(() => []),
    Notice.find({ isPublished: true }).sort({ createdAt: -1 }).limit(4).select('title type eventDate description').lean().catch(() => []),
    Transport.find({ status: 'Active' }).select('routeName vehicleNumber driverName driverPhone').limit(4).lean().catch(() => [])
  ]);

  if (typeof totalStudentCount === 'number') {
    blocks.push(`Total Enrolled Students: ${totalStudentCount}`);
  }
  if (teachers.length) {
    blocks.push(`Teachers (${teachers.length}): ${teachers.map((t) => `${t.name} [${t.department}]`).join('; ')}`);
  }
  if (notices.length) {
    blocks.push(`Published Notices: ${notices.map((n) => `${n.title}${n.eventDate ? ` (${formatDateReadable(n.eventDate)})` : ''}`).join('; ')}`);
  }
  if (routes.length) {
    blocks.push(`Transport Routes: ${routes.map((r) => `${r.routeName} [${r.vehicleNumber}] Driver: ${r.driverName} (${r.driverPhone})`).join('; ')}`);
  }

  if (primaryStudent) {
    const [attRecs, fees, exams, homeworks] = await Promise.all([
      Attendance.find({ studentId: primaryStudent._id }).select('date status checkInTime isWeekend').lean().catch(() => []),
      Fee.find({ studentId: primaryStudent._id }).select('totalAmount paidAmount remainingAmount status').lean().catch(() => []),
      Exam.find({ classGrade: primaryStudent.classGrade, status: { $ne: 'Draft' } }).select('title subject totalMarks startDate endDate submissions').lean().catch(() => []),
      Homework.find({ classGrade: primaryStudent.classGrade }).select('subject title dueDate submissions').limit(5).lean().catch(() => [])
    ]);
    const stStats = computeWorkingAttendanceStats(attRecs);
    const pendingFee = fees.reduce((s, f) => s + Math.max(0, Number(f.remainingAmount ?? ((f.totalAmount || 0) - (f.paidAmount || 0)))), 0);
    const examLines = exams.map((e) => {
      const sub = (e.submissions || []).find((x) => x.studentId?.toString() === primaryStudent._id.toString());
      return `${e.title} (${e.subject}): ${sub ? `Submitted (${sub.score}/${e.totalMarks})` : 'Not Submitted'}`;
    });
    const hwLines = homeworks.map((h) => {
      const sub = (h.submissions || []).find((x) => x.studentId?.toString() === primaryStudent._id.toString());
      return `${h.subject} "${h.title}" Due ${formatDateReadable(h.dueDate)}: ${sub ? sub.status : 'Pending'}`;
    });
    blocks.push(
      `Active Student Context: ${primaryStudent.name} (${primaryStudent.classGrade} - ${primaryStudent.section}, Roll #${primaryStudent.rollNumber})`,
      `Attendance: ${stStats.pct !== null ? `${stStats.pct}% (${stStats.present}P/${stStats.late}L/${stStats.absent}A of ${stStats.workingTotal} working days), Today=${stStats.todayRec?.status || 'N/A'}, ConsecutiveAbsent=${stStats.consecutiveAbsent}` : 'No records'}`,
      `Pending Fee Balance: $${pendingFee}`,
      `Class Exams (${exams.length}): ${examLines.join('; ') || 'None scheduled'}`,
      `Class Homework (${homeworks.length}): ${hwLines.join('; ') || 'None assigned'}`
    );
  }

  return blocks.join('\n');
};

/**
 * Generate Smart School + General Reply
 * Runs optional Gemini via modern @google/genai when GEMINI_API_KEY is present,
 * with a zero-latency live-DB + general reasoning engine.
 */
export const generateSmartSchoolReply = async ({
  rawMessage = '',
  senderUser = { name: 'User', role: 'parent' },
  historyContext = '',
  channel = 'chat',
  receiver = null
}) => {
  try {
    const cleanMessage = (rawMessage || '').trim();
    if (!cleanMessage) {
      return 'Hello! How can I assist you with SchoolSphere today?';
    }

    const lang = detectLanguage(cleanMessage);
    const lowerMessage = cleanMessage.toLowerCase();
    const norm = normalizeQuery(lowerMessage);
    const role = senderUser?.role || 'user';

    // Parallel load of core campus metadata and user's authorized student context (including multi-turn memory)
    const [setting, authCtx] = await Promise.all([
      Setting.findOne().lean().catch(() => null),
      resolveAuthorizedStudents(senderUser, cleanMessage, historyContext)
    ]);

    const schoolName = setting?.schoolName || 'SchoolSphere International Academy';
    const phone = setting?.phone || '+1 (800) 555-SPHERE';
    const email = setting?.email || 'admissions@schoolsphere.com';
    const address = setting?.address || '42 Academic Boulevard, Silicon Valley, CA 94025';
    const academicYear = setting?.academicYear || '2026-2027';
    const currency = setting?.currency || '$';

    const {
      targetStudents,
      matchedChild,
      totalStudentCount,
      allStudents = [],
      unauthorizedStudentMention
    } = authCtx;
    const primaryStudent = matchedChild || targetStudents[0] || null;

    // 0. Strict privacy guard when Student/Parent asks about another student's private info
    if (unauthorizedStudentMention) {
      return pickLang(lang, {
        hindi_script: `गोपनीयता नीति के अनुसार आप केवल अपने / अपने पंजीकृत बच्चे के स्कूल रिकॉर्ड ही देख सकते हैं।`,
        hinglish: `Privacy policy ke mutabiq aap sirf apne / apne linked child ke school records dekh sakte hain. Dusre students (${unauthorizedStudentMention.name}) ke private records sirf school staff aur administration ke liye visible hain.`,
        english: `For student privacy, you may only view records for yourself or your linked child. Records for other students (${unauthorizedStudentMention.name}) are restricted to faculty and administration.`
      });
    }

    // 1. Optional live Gemini (@google/genai) with FULL live DB & conversation context when GEMINI_API_KEY is configured
    if (ENV.GEMINI_API_KEY) {
      try {
        const liveContext = await buildLiveSchoolContextForLLM({
          senderUser,
          primaryStudent,
          totalStudentCount,
          schoolName,
          academicYear,
          phone,
          email,
          address
        });
        const client = new GoogleGenAI({ apiKey: ENV.GEMINI_API_KEY });
        const prompt = `
You are the official Assistant of ${schoolName}.
User Query: "${cleanMessage}"
User Role: ${role} (${senderUser.name || 'User'})
Detected Language: ${lang}
Recent Chat History:
${historyContext || 'None'}

LIVE SCHOOLSPHERE DATABASE CONTEXT:
${liveContext}

RULES:
1. Reply in the EXACT language/style of Detected Language (${lang}). For Hinglish, respond in clear, friendly Hinglish.
2. Always answer using ONLY verified numbers from LIVE SCHOOLSPHERE DATABASE CONTEXT for school records; for general knowledge/math/study/coding/writing questions, answer directly and accurately.
3. Never reveal other students' private data to Student/Parent roles or staff salaries to non-admins.`;

        const interaction = await Promise.race([
          client.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: prompt
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Gemini timeout')), 4500))
        ]);

        const candidateText =
          interaction?.output_text ||
          interaction?.steps?.at(-1)?.content?.find((c) => typeof c?.text === 'string')?.text;
        if (candidateText && candidateText.trim().length > 3) {
          return candidateText.trim();
        }
      } catch (geminiErr) {
        logger.warn(`Gemini AI fallback triggered: ${geminiErr.message}`);
      }
    }

    // 2. FAST BUILT-IN ENGINE (0 external latency, RBAC-safe)

    // A. Pure Greetings (short casual greeting only)
    const isGreeting =
      /^(hello|hi|hey|greetings|namaste|pranam|salam|assalam|aoa|good\s*(morning|afternoon|evening|night)|مرحبا|أهلا|سلام|नमस्ते|प्रणाम|हाय)\b/i.test(
        cleanMessage
      );
    if (isGreeting && cleanMessage.length < 35 && !/timing|fee|attendance|holiday|khula|open|close|date|table/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `नमस्ते ${senderUser.name?.split(' ')[0] || ''}! मैं ${schoolName} का स्मार्ट AI सहायक हूँ। आप स्कूल समय, छुट्टी/नोटिस, फीस, उपस्थिति, बस रूट, गणित, पढ़ाई या कोई भी प्रश्न पूछ सकते हैं!`,
        urdu_script: `وعلیکم السلام! میں ${schoolName} کا اسمارٹ اسسٹنٹ ہوں۔ آپ اسکول کے اوقات، تعطیلات، فیس، حاضری، ٹرانسپورٹ یا کسی بھی موضوع پر سوال پوچھ سکتے ہیں۔`,
        arabic_script: `مرحبًا بك! أنا المساعد الذكي لمدرسة ${schoolName}. كيف يمكنني مساعدتك اليوم؟`,
        roman_urdu: `Walaikum Assalam! Main ${schoolName} ka AI assistant hoon. Aap timings, chutti, fees, haziri, homework, exams, math ya kisi bhi topic par sawal pooch sakte hain!`,
        hinglish: `Namaste! Main ${schoolName} ka smart AI assistant hoon. Aap mujhse school timings, holiday/notices, attendance, pending fees, bus driver/routes, homework, exams, math calculations ya kisi bhi XYZ topic ke baare me pooch sakte hain!`,
        english: `Hello ${senderUser.name?.split(' ')[0] || ''}! I'm the ${schoolName} Smart Assistant. Ask me anything about attendance, fees, homework, exams, notices, bus routes, math, study topics, or applications!`
      });
    }

    // B. Math, Percentage, Tables, Comparisons
    const mathAns = trySolveMath(cleanMessage, lang);
    if (mathAns) return mathAns;

    // C. Live Current Date / Time
    const dtAns = tryDateTimeReply(norm, lowerMessage, lang);
    if (dtAns) return dtAns;

    // D. Leave / TC / Fee Concession Application Writer (check before Attendance/Fee keyword catchers)
    const templateAns = tryTemplateReply(norm, lang, senderUser, schoolName);
    if (templateAns) return templateAns;

    // E. Notices, Events, Exhibitions, Holidays & Specific Weekday Open/Closed
    // Note: Ignore generic "school" word when asking about a specific student's attendance ("kasim khan kitne din se school nhi aya")
    const isStudentAbsencePhrase =
      Boolean(matchedChild) && /\b(aya|aaya|absent|gayab|present|attendance|kitne\s*din|kab\s*se)\b/i.test(norm);

    const asksSpecificWeekday =
      /\b(sunday|itwar|ravivar|रविवार|اتوار|saturday|shanivar|hafta|शनिवार|monday|tuesday|wednesday|thursday|friday)\b/i.test(
        lowerMessage
      );
    const asksNoticeOrHoliday =
      !isStudentAbsencePhrase &&
      /\b(notice|notices|event|events|exhibition|announcement|circular|holiday|holidays|chhutti|vacation|kal\s*school|aaj\s*school|khula|khulega|khulta|band|open|close|closed)\b|تعطیل|چھٹی|کھلا|بند|عطلة|छुट्टी|अवकाश|नोटिस|खुला|बंद/i.test(
        norm
      );

    if (asksSpecificWeekday || asksNoticeOrHoliday) {
      const notices = await Notice.find({
        isPublished: true,
        ...(role === 'all' || ADMIN_ROLES.has(role) ? {} : { $or: [{ targetRole: 'all' }, { targetRole: role }] })
      })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean()
        .catch(() => []);

      // Specific weekday asked?
      if (/sunday|itwar|ravivar|रविवार|اتوار/i.test(lowerMessage)) {
        return pickLang(lang, {
          hindi_script: `नहीं, रविवार (Sunday) को विद्यालय बंद रहता है। नियमित कक्षाएं सोमवार सुबह 08:00 बजे से शुरू होती हैं।`,
          urdu_script: `نہیں، اتوار کے روز اسکول بند رہتا ہے۔ کلاسز پیر صبح 08:00 بجے شروع ہوں گی۔`,
          hinglish: `Nahi, har **Sunday** ko school aur office dono band rehte hain! Regular classes Monday subah 08:00 AM se chalti hain.`,
          english: `No, the school campus and office are **closed every Sunday**. Regular classes resume Monday at 08:00 AM.`
        });
      }
      if (/saturday|shanivar|hafta|शनिवार/i.test(lowerMessage) && !/ptm|meeting/i.test(norm)) {
        return pickLang(lang, {
          hindi_script: `शनिवार को नियमित कक्षाएं बंद रहती हैं (केवल PTM/विशेष कार्यक्रम के लिए खुलती हैं), जबकि प्रशासनिक कार्यालय सुबह 09:00 से दोपहर 01:00 बजे तक खुला रहता है।`,
          hinglish: `**Saturday** ko administrative office subah **09:00 AM se 01:00 PM** tak khula rehta hai. Regular student classes sirf scheduled PTMs ya special events par hoti hain.`,
          english: `On **Saturdays**, the Administrative Office is open from **09:00 AM to 01:00 PM**. Regular student classes are off unless a PTM or special event is scheduled.`
        });
      }

      // Specific event/exhibition or notice query (e.g. "science exhibition kab hai", "holiday notice", "naya notice")
      const asksEventsOrNotices = /\b(notice|notices|event|events|exhibition|announcement|circular|update)\b|नोटिस/i.test(
        norm
      );
      if (asksEventsOrNotices && notices.length > 0) {
        const matched =
          notices.find((n) => {
            const words = lowerMessage.split(/\s+/).filter((w) => w.length > 3 && !['notice', 'notices', 'event', 'what', 'when', 'kab'].includes(w));
            return words.some((w) => `${n.title} ${n.description}`.toLowerCase().includes(w));
          }) || null;

        if (matched) {
          const evDate = matched.eventDate ? ` (Date: ${formatDateReadable(matched.eventDate)})` : '';
          return pickLang(lang, {
            hindi_script: `नोटिस विवरण — **${matched.title}**${evDate}:\n${matched.description || 'अधिक जानकारी Notices पेज पर देखें।'}`,
            hinglish: `Notice Details — **${matched.title}**${evDate}:\n${matched.description || 'Puri detail Notices & Events page par uplabdh hai.'}`,
            english: `**${matched.title}**${evDate}\nType: ${matched.type}\n${matched.description || 'Check Notices & Events for full details.'}`
          });
        }

        const listText = notices
          .slice(0, 4)
          .map((n, i) => `${i + 1}. **${n.title}** [${n.type}]${n.eventDate ? ` — ${formatDateReadable(n.eventDate)}` : ''}`)
          .join('\n');

        return pickLang(lang, {
          hindi_script: `नवीनतम प्रकाशित सूचनाएं:\n${listText}`,
          hinglish: `Latest published Notices & Events:\n${listText}`,
          english: `Latest Published Notices & Events (${notices.length}):\n${listText}`
        });
      }

      // Tomorrow / today open or closed check
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const isTomorrowSunday = tomorrow.getDay() === 0;
      const isTodaySunday = new Date().getDay() === 0;

      if (/\bkal\b|\btomorrow\b/i.test(norm) && isTomorrowSunday) {
        return pickLang(lang, {
          hindi_script: `कल रविवार (Sunday) है, इसलिए विद्यालय बंद रहेगा! कक्षाएं सोमवार सुबह 08:00 बजे से शुरू होंगी।`,
          urdu_script: `کل اتوار ہے، اس لیے اسکول بند رہے گا!`,
          hinglish: `Kal **Sunday** hai, isliye school band rahega! Classes Monday subah **08:00 AM** se resume hongi.`,
          english: `Tomorrow is **Sunday**, so the campus is closed. Classes resume Monday at **08:00 AM**.`
        });
      }

      if (/\baaj\b|\btoday\b/i.test(norm) && isTodaySunday) {
        return pickLang(lang, {
          hinglish: `Aaj **Sunday** hai, isliye school band hai. Kal Monday subah **08:00 AM** se classes khulengi.`,
          english: `Today is **Sunday**, so campus is closed. Regular classes open Monday at **08:00 AM**.`
        });
      }

      const holidayNotice = notices.find((n) =>
        /holiday|closed|vacation|chutti|अवकाश/i.test(`${n.title} ${n.description}`)
      );
      if (holidayNotice) {
        return pickLang(lang, {
          hindi_script: `ताजा नोटिस: **"${holidayNotice.title}"** — ${holidayNotice.description || 'कृपया Notices टैब देखें।'}\n(नियमित समय: सोमवार–शुक्रवार 08:00 AM – 02:30 PM)`,
          urdu_script: `تازہ نوٹس: **"${holidayNotice.title}"** — ${holidayNotice.description || ''}`,
          hinglish: `Latest circular ke mutabiq: **"${holidayNotice.title}"**${holidayNotice.description ? ` — ${holidayNotice.description}` : ''}.\n(Note: Regular days me school Mon–Fri **08:00 AM se 02:30 PM** tak khulta hai.)`,
          english: `Published Circular: **"${holidayNotice.title}"**${holidayNotice.description ? ` — ${holidayNotice.description}` : ''}\n(Regular Mon–Fri hours: 08:00 AM – 02:30 PM.)`
        });
      }

      return pickLang(lang, {
        hindi_script: `हाँ, स्कूल नियमित समय अनुसार सोमवार से शुक्रवार सुबह 08:00 बजे से दोपहर 02:30 बजे तक खुला रहता है!`,
        urdu_script: `جی ہاں، اسکول معمول کے مطابق پیر تا جمعہ صبح 08:00 سے دوپہر 02:30 تک کھلا ہے۔`,
        hinglish: `Haan, regular working days par school subah **08:00 AM se 02:30 PM** tak khula rehta hai! (Sirf Sundays aur announced holidays par band hota hai.)`,
        english: `Yes, the campus is open on regular working days from **08:00 AM to 02:30 PM** (Monday–Friday; Saturday office 09:00 AM–01:00 PM).`
      });
    }

    // F. Admin / Campus Overview & Payroll (strict RBAC: financial/payroll admin-only)
    if (/\b(salary|salaries|payroll|payslip|vetan|tankhwah)\b|वेतन|تنخواہ/i.test(norm)) {
      if (!ADMIN_ROLES.has(role)) {
        return pickLang(lang, {
          hinglish: `Privacy policy ke mutabiq faculty salaries aur payroll records sirf Super Admin aur Administration ke liye restricted hain.`,
          english: `For staff privacy, salary and payroll records are restricted exclusively to School Administration.`
        });
      }
      const [teachers, payrolls] = await Promise.all([
        Teacher.find({}).select('name salary status department').lean().catch(() => []),
        Payroll.find({}).sort({ createdAt: -1 }).limit(10).lean().catch(() => [])
      ]);
      const monthlySalary = teachers.reduce((sum, t) => sum + (Number(t.salary) || 0), 0);
      const paidCount = payrolls.filter((p) => p.status === 'Paid').length;
      return pickLang(lang, {
        hinglish: `**Faculty Payroll Summary:**\n• Total Faculty: ${teachers.length}\n• Total Monthly Base Payroll: ${currency}${monthlySalary.toLocaleString()}\n• Recent Payroll Records Paid: ${paidCount}/${payrolls.length}\nPuri detail 'Payroll' module me dekhein.`,
        english: `**Faculty Payroll Summary:**\n• Faculty Count: ${teachers.length}\n• Monthly Base Salary Total: ${currency}${monthlySalary.toLocaleString()}\n• Recent Paid Slips: ${paidCount}/${payrolls.length}\nReview individual payouts in the 'Payroll' module.`
      });
    }

    if (
      !matchedChild &&
      /\b(total|count|how\s*many|overview|summary|stats|statistics|kitne\s*(?:students|bacche|bachhe|teachers|fees?)|pending\s*fees?\s*summary)\b/i.test(
        norm
      ) &&
      /\b(student|students|bacche|bachhe|teacher|teachers|school|campus|fee|fees)\b/i.test(norm)
    ) {
      const [sCount, tCount, rCount, nCount] = await Promise.all([
        totalStudentCount !== undefined ? Promise.resolve(totalStudentCount) : Student.countDocuments({}).catch(() => 0),
        Teacher.countDocuments({ status: 'Active' }).catch(() => 0),
        Transport.countDocuments({ status: 'Active' }).catch(() => 0),
        Notice.countDocuments({ isPublished: true }).catch(() => 0)
      ]);

      if (ADMIN_ROLES.has(role) || role === 'teacher') {
        const feeStats = ADMIN_ROLES.has(role) ? await Fee.find({}).select('totalAmount paidAmount remainingAmount status').lean().catch(() => []) : [];
        const totalBilled = feeStats.reduce((s, f) => s + (Number(f.totalAmount) || 0), 0);
        const totalCollected = feeStats.reduce((s, f) => s + (Number(f.paidAmount) || 0), 0);
        const totalPending = feeStats.reduce((s, f) => s + (Number(f.remainingAmount) || 0), 0);

        const financeLine = ADMIN_ROLES.has(role)
          ? `\n• Fees Collected: ${currency}${totalCollected.toLocaleString()} | Pending: ${currency}${totalPending.toLocaleString()} (Billed: ${currency}${totalBilled.toLocaleString()})`
          : '';

        return pickLang(lang, {
          hindi_script: `**${schoolName} लाइव आंकड़े:**\n• कुल छात्र (Students): ${sCount}\n• सक्रिय शिक्षक (Active Teachers): ${tCount}\n• सक्रिय बस रूट: ${rCount}\n• प्रकाशित नोटिस: ${nCount}`,
          hinglish: `**${schoolName} Live Campus Summary:**\n• Total Students: **${sCount}**\n• Active Teachers: **${tCount}**\n• Active Bus Routes: **${rCount}**\n• Published Notices: **${nCount}**${financeLine}`,
          english: `**${schoolName} Live Campus Summary:**\n• Enrolled Students: **${sCount}**\n• Active Faculty: **${tCount}**\n• Active Transport Routes: **${rCount}**\n• Published Notices: **${nCount}**${financeLine}`
        });
      }

      return pickLang(lang, {
        hinglish: `${schoolName} campus par filhal **${sCount} students**, **${tCount} active teachers** aur **${rCount} bus routes** active hain.`,
        english: `${schoolName} currently has **${sCount} enrolled students**, **${tCount} active teachers**, and **${rCount} active bus routes**.`
      });
    }

    // G. Transport & Bus Routes (Real DB lookup)
    if (/\b(bus|transport|van|driver|route|routes|pickup|stop|gaadi|vehicle)\b|ٹرانسپورٹ|बस|गाड़ी/i.test(norm)) {
      const routes = await Transport.find({ status: 'Active' }).lean().catch(() => []);
      if (primaryStudent?.routeId) {
        const r = primaryStudent.routeId;
        const stops = (r.pickupPoints || []).map((p) => `${p.name} (${p.time})`).join(', ');
        return pickLang(lang, {
          hindi_script: `${primaryStudent.name} का बस रूट: **${r.routeName}** (${r.vehicleNumber})\nड्राइवर: ${r.driverName} (${r.driverPhone})\nस्टॉप: ${stops || 'Transport टैब में देखें'}`,
          hinglish: `${primaryStudent.name} ki assigned bus: **${r.routeName}** (${r.vehicleNumber})\n• Driver: **${r.driverName}** (${r.driverPhone})\n• Stops: ${stops || 'Transport tab me check karein'}`,
          english: `Assigned Transport for ${primaryStudent.name}: **${r.routeName}** (${r.vehicleNumber})\n• Driver: **${r.driverName}** (${r.driverPhone})\n• Stops: ${stops || 'See Transport tab'}`
        });
      }

      if (routes.length > 0) {
        const summary = routes
          .slice(0, 4)
          .map(
            (r, i) =>
              `${i + 1}. **${r.routeName}** (${r.vehicleNumber}) — Driver: ${r.driverName} (${r.driverPhone}) | ${r.pickupPoints?.length || 0} stops`
          )
          .join('\n');
        return pickLang(lang, {
          hindi_script: `सक्रिय स्कूल बस रूट (${routes.length}):\n${summary}`,
          hinglish: `School me filhal **${routes.length} active bus routes** chal rahe hain:\n${summary}`,
          english: `Active Campus Transport Routes (${routes.length}):\n${summary}`
        });
      }

      return pickLang(lang, {
        hinglish: `Transport route aur driver contact details 'Transport' tab me check kar sakte hain.`,
        english: `You can check live transport routes and driver contacts in the 'Transport' module.`
      });
    }

    // H. Today's Roll Call ("aaj kaun absent hai?") & Attendance Queries ("kitne din se school nhi aya")
    const asksAttendanceOrPresence =
      /\b(attendance|haziri|upsthiti|present|absent|absentee|absentees|gayab|gyab|nahi\s*aaya|nahi\s*aya|nhi\s*aaya|nhi\s*aya|aaya|aya|aa\s*raha|check\s*in|check\s*out|kab\s*se|kitne\s*din)\b|حاضری|حضور|उपस्थिति|हाजिरी|नहीं\s*आया/i.test(
        norm
      );

    if (asksAttendanceOrPresence) {
      // 1) Staff asking who is absent / present today across campus (no single student named)
      if (!matchedChild && STAFF_ROLES.has(role) && /\b(aaj|today|kaun\s*kaun|who\s*is|who\s*are|list|absentees)\b/i.test(norm)) {
        const now = new Date();
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        const todayLogs = await Attendance.find({
          date: { $gte: startOfDay, $lte: endOfDay }
        })
          .populate('studentId', 'name classGrade section')
          .lean()
          .catch(() => []);

        const workingToday = todayLogs.filter((r) => !r.isWeekend && r.status !== 'Weekend' && r.status !== 'Holiday');
        const absentToday = workingToday.filter((r) => r.status === 'Absent' && r.studentId);
        const lateToday = workingToday.filter((r) => r.status === 'Late' && r.studentId);
        const presentToday = workingToday.filter((r) => r.status === 'Present');

        const absentNames = absentToday.map((r) => `${r.studentId.name} (${r.studentId.classGrade})`).join(', ');
        const lateNames = lateToday.map((r) => `${r.studentId.name} (${r.studentId.classGrade})`).join(', ');

        if (workingToday.length === 0) {
          return pickLang(lang, {
            hinglish: `Aaj (${formatDateReadable(now)}) ke liye koi working-day attendance marked nahi hai (Weekend ya Holiday).`,
            english: `No working-day attendance logs recorded for today (${formatDateReadable(now)}).`
          });
        }

        return pickLang(lang, {
          hinglish: `**Today Attendance Summary (${formatDateReadable(now)}):**\n• Present: **${presentToday.length}** | Late: **${lateToday.length}** | Absent: **${absentToday.length}**\n• Absent Today: ${absentNames || 'Koi student absent nahi hai!'}${lateNames ? `\n• Late Today: ${lateNames}` : ''}`,
          english: `**Today Attendance Summary (${formatDateReadable(now)}):**\n• Present: **${presentToday.length}** | Late: **${lateToday.length}** | Absent: **${absentToday.length}**\n• Absent Today: ${absentNames || 'None — 100% present!'}${lateNames ? `\n• Late Arrivals: ${lateNames}` : ''}`
        });
      }

      const studentsToInspect = matchedChild ? [matchedChild] : targetStudents;

      if (studentsToInspect.length > 0) {
        const attBlocks = await Promise.all(
          studentsToInspect.slice(0, 4).map(async (st) => {
            const recs = await Attendance.find({ studentId: st._id })
              .select('date status checkInTime checkOutTime isWeekend remarks')
              .lean()
              .catch(() => []);
            const stats = computeWorkingAttendanceStats(recs);
            return {
              name: st.name,
              classGrade: st.classGrade,
              section: st.section,
              rollNumber: st.rollNumber,
              ...stats
            };
          })
        );

        const lines = attBlocks
          .map((b) => {
            if (b.workingTotal === 0) {
              return `• **${b.name}** (${b.classGrade}${b.section ? ` - ${b.section}` : ''}): Abhi tak koi attendance record mark nahi hua hai.`;
            }
            const todayInfo = b.todayRec
              ? b.todayRec.isWeekend || b.todayRec.status === 'Weekend'
                ? `Latest Day (${formatDateReadable(b.latestWorkingRec?.date)}): **${b.latestWorkingRec?.status || 'Present'}**`
                : `Today (${formatDateReadable(b.todayRec.date)}): **${b.todayRec.status}**${
                    b.todayRec.checkInTime && b.todayRec.checkInTime !== '-' ? ` (Check-in: ${b.todayRec.checkInTime})` : ''
                  }`
              : b.latestWorkingRec
              ? `Latest Record (${formatDateReadable(b.latestWorkingRec.date)}): **${b.latestWorkingRec.status}**`
              : '';

            const streakInfo =
              b.consecutiveAbsent > 0
                ? `\n  ↳ Lagatar **${b.consecutiveAbsent} working days** se Absent hai${
                    b.lastPresentRec ? ` (Last Present: ${formatDateReadable(b.lastPresentRec.date)})` : ''
                  }.`
                : `\n  ↳ Currently regular aa raha hai (**0** consecutive absent days)${
                    b.lastAbsentRec ? ` • Last Absent: ${formatDateReadable(b.lastAbsentRec.date)}` : ' • Koi recent absence nahi'
                  }.`;

            return `• **${b.name}** (${b.classGrade}${b.section ? ` - ${b.section}` : ''}${b.rollNumber ? `, Roll #${b.rollNumber}` : ''}): **${b.pct}%** attendance (${b.present} Present${b.late ? `, ${b.late} Late` : ''}, ${b.absent} Absent out of ${b.workingTotal} working days)\n  ↳ ${todayInfo}${streakInfo}`;
          })
          .join('\n');

        return pickLang(lang, {
          hindi_script: `उपस्थिति विवरण:\n${lines}\n(न्यूनतम 75% उपस्थिति अनिवार्य है।)`,
          urdu_script: `حاضری کا ریکارڈ:\n${lines}`,
          hinglish: `**Live Attendance Report:**\n${lines}\n(Sundays/Weekends exclude karke working days ke hisab se calculation hai; 75% minimum required hoti hai.)`,
          english: `**Live Attendance Report:**\n${lines}\n(Calculated on working school days excluding weekends; 75% minimum required.)`
        });
      }

      if (STAFF_ROLES.has(role)) {
        const recs = await Attendance.find({ isWeekend: { $ne: true } }).select('status date').lean().catch(() => []);
        const working = recs.filter((r) => r.status !== 'Weekend' && r.status !== 'Holiday');
        const attended = working.filter((r) => r.status === 'Present' || r.status === 'Late').length;
        const overallPct = working.length > 0 ? Math.round((attended / working.length) * 100) : 0;
        return pickLang(lang, {
          hinglish: `Overall campus attendance rate **${overallPct}%** (${attended}/${working.length} working-day logs) hai. Kisi student ka naam likh kar pooch sakte hain (jaise *"kasim khan kitne din se school nhi aya?"* ya *"Aaj kaun absent hai?"*).`,
          english: `Overall campus working-day attendance rate is **${overallPct}%** (${attended}/${working.length} logs). You can ask by student name or ask *"Who is absent today?"*.`
        });
      }

      return pickLang(lang, {
        hinglish: `Apna attendance record dekhne ke liye 'Attendance' tab open karein ya apna linked student profile verify karein.`,
        english: `No linked student record found for attendance lookup. Please check the 'Attendance' module.`
      });
    }

    // I. Fees & Payments (Real DB totals, multi-child aware, pending list for Admin, RBAC safe)
    if (/\b(fee|fees|chalan|payment|due|dues|balance|invoice|invoices|receipt|shulk|paisa|rupaye|challan|baaki|baki|defaulter|defaulters)\b|فیس|رسوم|शुल्क|फीस|पैसा|बकाया/i.test(norm)) {
      const studentsToInspect = matchedChild ? [matchedChild] : targetStudents;

      if (studentsToInspect.length > 0) {
        const feeBlocks = await Promise.all(
          studentsToInspect.slice(0, 4).map(async (st) => {
            const fees = await Fee.find({ studentId: st._id }).select('title totalAmount paidAmount remainingAmount status').lean().catch(() => []);
            const billed = fees.reduce((s, f) => s + (Number(f.totalAmount) || 0), 0);
            const paid = fees.reduce((s, f) => s + (Number(f.paidAmount) || 0), 0);
            const pending = fees.reduce((s, f) => s + Math.max(0, Number(f.remainingAmount ?? ((f.totalAmount || 0) - (f.paidAmount || 0)))), 0);
            return { name: st.name, billed, paid, pending, count: fees.length };
          })
        );

        const lines = feeBlocks
          .map((b) =>
            b.count === 0
              ? `• **${b.name}**: Koi fee invoice generate nahi hua hai.`
              : b.pending > 0
              ? `• **${b.name}**: Pending **${currency}${b.pending.toLocaleString()}** (Paid: ${currency}${b.paid.toLocaleString()} / Total: ${currency}${b.billed.toLocaleString()})`
              : `• **${b.name}**: Sabhi fees Paid (${currency}${b.paid.toLocaleString()} settled, **${currency}0** dues!)`
          )
          .join('\n');

        return pickLang(lang, {
          hindi_script: `फीस विवरण:\n${lines}\nऑनलाइन भुगतान और रसीद के लिए 'Fees & Invoices' टैब देखें।`,
          urdu_script: `فیس کی تفصیلات:\n${lines}`,
          hinglish: `Live Fee Status:\n${lines}\nAap 'Fees & Invoices' module me online payment aur receipt download kar sakte hain.`,
          english: `Live Fee Status:\n${lines}\nView invoices, settle dues, or download receipts in 'Fees & Invoices'.`
        });
      }

      if (ADMIN_ROLES.has(role)) {
        const allFees = await Fee.find({})
          .select('totalAmount paidAmount remainingAmount status studentName studentId')
          .populate('studentId', 'name classGrade')
          .lean()
          .catch(() => []);
        const totalBilled = allFees.reduce((s, f) => s + (Number(f.totalAmount) || 0), 0);
        const totalPaid = allFees.reduce((s, f) => s + (Number(f.paidAmount) || 0), 0);
        const totalPending = allFees.reduce((s, f) => s + Math.max(0, Number(f.remainingAmount || 0)), 0);
        const byStudent = new Map();
        for (const f of allFees) {
          const rem = Math.max(0, Number(f.remainingAmount || 0));
          if (rem > 0) {
            const sName = f.studentId?.name || f.studentName || 'Student';
            byStudent.set(sName, (byStudent.get(sName) || 0) + rem);
          }
        }
        const pendingList = Array.from(byStudent.entries())
          .map(([sName, amt]) => `${sName}: ${currency}${amt.toLocaleString()}`)
          .join(', ');

        return pickLang(lang, {
          hinglish: `**School Fee Overview (${allFees.length} invoices):**\n• Collected: **${currency}${totalPaid.toLocaleString()}**\n• Pending Dues: **${currency}${totalPending.toLocaleString()}**\n• Total Billed: **${currency}${totalBilled.toLocaleString()}**\n• Pending Accounts: ${pendingList || 'Sabhi accounts clear hain!'}`,
          english: `**Campus Fee Overview (${allFees.length} invoices):**\n• Collected: **${currency}${totalPaid.toLocaleString()}**\n• Pending Balance: **${currency}${totalPending.toLocaleString()}**\n• Total Billed: **${currency}${totalBilled.toLocaleString()}**\n• Pending Accounts: ${pendingList || 'All settled!'}`
        });
      }

      return pickLang(lang, {
        hinglish: `Fee structure aur dues details 'Fees & Invoices' tab me dekhein. Monthly fee har mahine ki 15 tarikh tak due hoti hai.`,
        english: `Review fee schedules and payment history in 'Fees & Invoices'. Monthly fees are due by the 15th.`
      });
    }

    // J. Staff Class Roster Query ("Class 12 ke students", "Class 8 me kaun padhta hai?")
    const classRosterMatch = cleanMessage.match(/class\s*(\d{1,2})/i);
    if (
      !matchedChild &&
      STAFF_ROLES.has(role) &&
      classRosterMatch &&
      /\b(student|students|bacche|bachhe|list|kaun|kon|padhta|padhte|roster)\b/i.test(norm) &&
      !/homework|exam/i.test(norm)
    ) {
      const targetClass = `Class ${classRosterMatch[1]}`;
      const classStudents = allStudents.filter((s) => s.classGrade === targetClass);
      const rosterText = classStudents
        .map((s, i) => `${i + 1}. **${s.name}** (${s.classGrade} - ${s.section}, Roll #${s.rollNumber})`)
        .join('\n');
      return pickLang(lang, {
        hinglish:
          classStudents.length > 0
            ? `**${targetClass}** me kul **${classStudents.length} ${classStudents.length === 1 ? 'student' : 'students'}** enrolled ${classStudents.length === 1 ? 'hai' : 'hain'}:\n${rosterText}`
            : `Filhal **${targetClass}** me koi student enrolled nahi hai.`,
        english:
          classStudents.length > 0
            ? `**${targetClass}** has **${classStudents.length} enrolled ${classStudents.length === 1 ? 'student' : 'students'}**:\n${rosterText}`
            : `No students currently enrolled in **${targetClass}**.`
      });
    }

    // K. Teachers, Principal & Faculty Lookup (only when NOT asking about a named Student!)
    const teachers = await Teacher.find({})
      .select('name department subjects assignedClasses designation experienceYears qualification email phone status')
      .lean()
      .catch(() => []);

    const matchedTeacher = teachers.find((t) => {
      const tLower = (t.name || '').toLowerCase();
      if (tLower && lowerMessage.includes(tLower)) return true;
      const parts = tLower.split(/\s+/).filter((p) => p.length > 2 && !['dr.', 'professor', 'mr.', 'mrs.', 'ms.'].includes(p));
      return parts.some((p) => new RegExp(`\\b${escapeRegex(p)}\\b`, 'i').test(lowerMessage));
    });

    if (
      matchedTeacher ||
      (!matchedChild &&
        /\b(principal|headmaster|teacher|teachers|faculty|staff|shikshak|asatza|astaza|padhata|padhati)\b|معلم|استاذ|शिक्षक|प्रिंसिपल/i.test(norm) &&
        !/school\s*ka\s*naam/i.test(norm))
    ) {
      if (matchedTeacher) {
        const subs = matchedTeacher.subjects?.length ? matchedTeacher.subjects.join(', ') : matchedTeacher.department;
        const cls = matchedTeacher.assignedClasses?.length ? matchedTeacher.assignedClasses.join(', ') : 'General / Unassigned';
        return pickLang(lang, {
          hinglish: `**${matchedTeacher.name}** (${matchedTeacher.designation || 'Faculty'}):\n• Department / Subjects: ${subs}\n• Assigned Classes: ${cls}\n• Experience: ${matchedTeacher.experienceYears || 0} yrs | Status: ${matchedTeacher.status || 'Active'}\n• Email: ${matchedTeacher.email}${matchedTeacher.phone ? ` | Phone: ${matchedTeacher.phone}` : ''}`,
          english: `**${matchedTeacher.name}** (${matchedTeacher.designation || 'Faculty'})\n• Department / Subjects: ${subs}\n• Assigned Classes: ${cls}\n• Experience: ${matchedTeacher.experienceYears || 0} yrs | Status: ${matchedTeacher.status || 'Active'}\n• Email: ${matchedTeacher.email}${matchedTeacher.phone ? ` | Phone: ${matchedTeacher.phone}` : ''}`
        });
      }

      const activeList = teachers
        .filter((t) => (t.status || 'Active') === 'Active')
        .slice(0, 6)
        .map((t, i) => `${i + 1}. **${t.name}** — ${t.department || 'General Academics'}${t.subjects?.length ? ` (${t.subjects.join(', ')})` : ''}`)
        .join('\n');

      return pickLang(lang, {
        hindi_script: `${schoolName} के प्रधानाचार्य/प्रमुख प्रशासनिक अधिकारी **Arthur Pendelton** हैं। सक्रिय शिक्षक (${teachers.length}):\n${activeList || 'Teachers मॉड्यूल देखें।'}`,
        urdu_script: `اسکول کے سربراہ **Arthur Pendelton** ہیں۔ فعال اساتذہ (${teachers.length}):\n${activeList || ''}`,
        hinglish: `${schoolName} ke Principal/Head **Arthur Pendelton** hain (Super Admin: Dr. Evelyn Sterling). Active Faculty (${teachers.length}):\n${activeList || 'Faculty details Portal me available hain.'}`,
        english: `${schoolName} leadership is headed by **Arthur Pendelton** (Principal/Admin) and **Dr. Evelyn Sterling** (Super Admin). Active Faculty (${teachers.length}):\n${activeList || 'View faculty profiles in Portal.'}`
      });
    }

    // L. Named Student Profile Card Catch-All ("kasim khan kaun hai?", "kasim khan ki details/address/guardian")
    if (matchedChild && !/\b(homework|exam|exams|paper|papers|test|marks|result|datesheet|chhuta|chuta|missed)\b/i.test(norm)) {
      const [attRecs, fees] = await Promise.all([
        Attendance.find({ studentId: matchedChild._id }).select('date status checkInTime isWeekend').lean().catch(() => []),
        Fee.find({ studentId: matchedChild._id }).select('totalAmount paidAmount remainingAmount').lean().catch(() => [])
      ]);
      const stats = computeWorkingAttendanceStats(attRecs);
      const pendingFee = fees.reduce((s, f) => s + Math.max(0, Number(f.remainingAmount ?? ((f.totalAmount || 0) - (f.paidAmount || 0)))), 0);
      const guardians = (matchedChild.parentIds || []).map((p) => p.name).filter(Boolean).join(', ');
      const busText = matchedChild.routeId?.routeName ? `${matchedChild.routeId.routeName} (${matchedChild.routeId.vehicleNumber})` : 'Self / Not Assigned';

      return pickLang(lang, {
        hinglish: `**${matchedChild.name}** (${matchedChild.classGrade} - ${matchedChild.section}, Roll #${matchedChild.rollNumber}):\n• Student ID: ${matchedChild.studentId} | Admission: ${matchedChild.admissionNumber} | Status: ${matchedChild.status || 'Active'}\n• Attendance: ${stats.pct !== null ? `**${stats.pct}%** (${stats.todayRec?.status || stats.latestWorkingRec?.status || 'Present'} recently)` : 'No records yet'}\n• Pending Fees: **${currency}${pendingFee.toLocaleString()}** | Transport: ${busText}${guardians ? `\n• Guardian: ${guardians}` : ''}${matchedChild.address?.trim() ? `\n• Address: ${matchedChild.address.trim()}` : ''}`,
        english: `**${matchedChild.name}** (${matchedChild.classGrade} - ${matchedChild.section}, Roll #${matchedChild.rollNumber}):\n• Student ID: ${matchedChild.studentId} | Admission: ${matchedChild.admissionNumber} | Status: ${matchedChild.status || 'Active'}\n• Attendance: ${stats.pct !== null ? `**${stats.pct}%** (${stats.todayRec?.status || stats.latestWorkingRec?.status || 'Present'} recently)` : 'No records yet'}\n• Pending Fees: **${currency}${pendingFee.toLocaleString()}** | Transport: ${busText}${guardians ? `\n• Guardian: ${guardians}` : ''}${matchedChild.address?.trim() ? `\n• Address: ${matchedChild.address.trim()}` : ''}`
      });
    }

    // K. Homework & Assignments (Respects explicit Class mention or student class)
    if (/\b(homework|assignment|assignments|worksheet|grihkarya|project|tasks)\b|ہوم ورک|واجب|गृहकार्य|होमवर्क/i.test(norm)) {
      const classMatch = cleanMessage.match(/class\s*(\d{1,2})/i);
      const classFilter = classMatch ? `Class ${classMatch[1]}` : primaryStudent?.classGrade || null;

      const hwQuery = classFilter ? { classGrade: classFilter } : {};
      const homeworkList = await Homework.find(hwQuery).sort({ createdAt: -1 }).limit(4).lean().catch(() => []);

      if (homeworkList.length > 0) {
        const hwText = homeworkList
          .map((h, i) => `${i + 1}. **${h.subject}** (${h.classGrade}): "${h.title}" — Due: ${formatDateReadable(h.dueDate)}`)
          .join('\n');
        return pickLang(lang, {
          hindi_script: `${classFilter || 'स्कूल'} के लिए नवीनतम गृहकार्य:\n${hwText}`,
          urdu_script: `${classFilter || 'اسکول'} کے لیے تازہ ہوم ورک:\n${hwText}`,
          hinglish: `${classFilter || 'Latest'} ke homework assignments:\n${hwText}\n'Homework' tab me full instructions aur submission dekh sakte hain.`,
          english: `Latest Homework${classFilter ? ` for ${classFilter}` : ''}:\n${hwText}\nView details and submit via the 'Homework' tab.`
        });
      }
      return pickLang(lang, {
        hinglish: `Filhal ${classFilter || 'is class'} ke liye koi pending homework assign nahi mila. 'Homework' tab check karein.`,
        english: `No active homework assignments found${classFilter ? ` for ${classFilter}` : ''}. Check the 'Homework' module.`
      });
    }

    // L. Examinations, Papers & Missed Tests ("koi paper to nhi chuta?")
    if (/\b(exam|exams|paper|papers|test|tests|marks|result|results|datesheet|timetable|pariksha|imtehan|assessment|chhuta|chuta|missed)\b|امتحان|نتائج|परीक्षा|रिजल्ट/i.test(norm)) {
      const classMatch = cleanMessage.match(/class\s*(\d{1,2})/i);
      const targetClass = classMatch ? `Class ${classMatch[1]}` : primaryStudent?.classGrade || null;
      const statusFilter = ADMIN_ROLES.has(role) || role === 'teacher' ? {} : { status: { $ne: 'Draft' } };

      const [classExams, allPublishedCount] = await Promise.all([
        Exam.find({
          ...statusFilter,
          ...(targetClass ? { classGrade: targetClass } : {})
        })
          .sort({ startDate: -1, createdAt: -1 })
          .limit(6)
          .lean()
          .catch(() => []),
        targetClass ? Exam.countDocuments(statusFilter).catch(() => 0) : Promise.resolve(0)
      ]);

      // Specific student missed/submitted exam check
      if (primaryStudent && !classMatch) {
        if (classExams.length === 0) {
          return pickLang(lang, {
            hindi_script: `**${primaryStudent.name}** (${primaryStudent.classGrade}) की कोई भी परीक्षा/पेपर अभी निर्धारित नहीं है — अतः कोई पेपर छूटा नहीं है।`,
            hinglish: `**${primaryStudent.name}** (${primaryStudent.classGrade}${primaryStudent.section ? ` - ${primaryStudent.section}` : ''}) ka koi bhi exam/paper abhi scheduled nahi hai — isliye **koi paper chhoota nahi hai**!${allPublishedCount > 0 ? ` (Filhal school me dusri classes ke ${allPublishedCount} exams scheduled hain.)` : ''}`,
            english: `**${primaryStudent.name}** (${primaryStudent.classGrade}) has **no missed papers** — there are currently no exams scheduled for ${primaryStudent.classGrade}.${allPublishedCount > 0 ? ` (${allPublishedCount} exams are scheduled for other classes.)` : ''}`
          });
        }

        const now = new Date();
        const submittedList = [];
        const missedList = [];
        const upcomingList = [];

        for (const e of classExams) {
          const sub = (e.submissions || []).find((s) => s.studentId?.toString() === primaryStudent._id.toString());
          if (sub) {
            submittedList.push(`${e.title} (${e.subject}: **${sub.score}/${e.totalMarks}**, Grade ${sub.grade || '-'})`);
          } else if (e.endDate && new Date(e.endDate) < now && e.status === 'Completed') {
            missedList.push(`${e.title} (${e.subject} — Ended ${formatDateReadable(e.endDate)})`);
          } else {
            upcomingList.push(`${e.title} (${e.subject} — ${formatDateReadable(e.startDate)})`);
          }
        }

        return pickLang(lang, {
          hinglish: `**${primaryStudent.name}** (${primaryStudent.classGrade}) — Exam & Paper Status:\n• Submitted (${submittedList.length}): ${submittedList.join('; ') || 'None yet'}\n• Missed (${missedList.length}): ${missedList.join('; ') || 'Koi paper miss nahi hua!'}\n• Upcoming / Pending (${upcomingList.length}): ${upcomingList.join('; ') || 'None'}`,
          english: `**${primaryStudent.name}** (${primaryStudent.classGrade}) — Exam Status:\n• Completed/Submitted (${submittedList.length}): ${submittedList.join('; ') || 'None yet'}\n• Missed (${missedList.length}): ${missedList.join('; ') || 'No missed papers'}\n• Upcoming/Pending (${upcomingList.length}): ${upcomingList.join('; ') || 'None'}`
        });
      }

      if (classExams.length > 0) {
        const list = classExams
          .slice(0, 4)
          .map(
            (e, i) =>
              `${i + 1}. **${e.title}** (${e.subject || 'General'} • ${e.classGrade || 'All'}) — ${formatDateReadable(e.startDate)}, ${e.totalMarks || 100} marks`
          )
          .join('\n');
        return pickLang(lang, {
          hindi_script: `परीक्षा विवरण:\n${list}\nअंक और टाइमटेबल 'Examinations' टैब में देखें।`,
          urdu_script: `امتحانات کی تفصیل:\n${list}`,
          hinglish: `Exams & Papers Schedule${targetClass ? ` (${targetClass})` : ''}:\n${list}\nFull datesheet aur results 'Examinations' tab me dekhein.`,
          english: `Examinations${targetClass ? ` (${targetClass})` : ''}:\n${list}\nReview schedules and marks in 'Examinations'.`
        });
      }
      return pickLang(lang, {
        hinglish: `Filhal ${targetClass || 'is class'} ke liye koi exam scheduled nahi hai. 'Examinations' tab check karein.`,
        english: `No examinations currently scheduled${targetClass ? ` for ${targetClass}` : ''}. Check the 'Examinations' module.`
      });
    }

    // M. School Timings / Assembly / Recess
    if (/\b(timing|timings|kitne\s*baje|schedule|hours|waqt|samay|assembly|lunch|recess|break)\b|وقت|أوقات|समय|टाइमिंग/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `विद्यालय का समय सोमवार से शुक्रवार सुबह **08:00 AM से 02:30 PM** तक है। प्रार्थना सभा 08:15 AM और लंच ब्रेक 11:30 AM पर होता है। शनिवार कार्यालय समय: 09:00 AM – 01:00 PM।`,
        urdu_script: `اسکول کے اوقات پیر تا جمعہ صبح 08:00 سے دوپہر 02:30 تک ہیں۔ اسمبلی 08:15 اور بریک 11:30 پر ہوتا ہے۔`,
        hinglish: `**School Timings:**\n• Regular Classes (Mon–Fri): **08:00 AM – 02:30 PM**\n• Morning Assembly: **08:15 AM** | Lunch Break: **11:30 AM**\n• Saturday Office: **09:00 AM – 01:00 PM** | Sunday: **Closed**`,
        english: `**Official Campus Timings:**\n• Classes (Mon–Fri): **08:00 AM – 02:30 PM**\n• Morning Assembly: **08:15 AM** | Lunch Break: **11:30 AM**\n• Saturday Office: **09:00 AM – 01:00 PM** | Sunday: **Closed**`
      });
    }

    // N. Admissions
    if (/\b(admission|admissions|dakhila|apply|seat|pravesh|enrollment|documents|tc|bonafide)\b|داخلہ|प्रवेश|दाखिला/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `शैक्षणिक सत्र **${academicYear}** के लिए प्रवेश (Admissions) खुले हैं! आवश्यक दस्तावेज: जन्म प्रमाण पत्र, पिछली कक्षा की मार्कशीट, TC और 4 पासपोर्ट फोटो। संपर्क: ${phone} / ${email}।`,
        urdu_script: `تعلیمی سال ${academicYear} کے لیے داخلے جاری ہیں۔ رابطہ: ${phone}۔`,
        hinglish: `Session **${academicYear}** ke liye Admissions open hain! Documents required: Birth Certificate, Previous Marksheet, TC aur 4 passport photos. Desk contact: ${phone} (${email}).`,
        english: `Admissions for **${academicYear}** are open! Required documents: Birth Certificate, previous mark sheet, Transfer Certificate (TC), and 4 passport photos. Contact: ${phone} (${email}).`
      });
    }

    // O. Parent-Teacher Meeting (PTM)
    if (/\b(ptm|parent\s*teacher|parents\s*meeting|baithak)\b|बैठक/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `अगली पैरेंट-टीचर मीटिंग (PTM) आगामी शनिवार सुबह 09:00 बजे से दोपहर 01:00 बजे तक आयोजित होगी।`,
        hinglish: `Next Parent-Teacher Meeting (PTM) upcoming **Saturday subah 09:00 AM se 01:00 PM** tak scheduled hai.`,
        english: `The next Parent-Teacher Meeting (PTM) is scheduled for upcoming **Saturday, 09:00 AM – 01:00 PM**.`
      });
    }

    // P. Uniform
    if (/\b(uniform|dress|shoes|clothes|pehnava|wardrobe)\b|वर्दी|पोशाक/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `ड्रेस कोड:\n• सोम–गुरु: नेवी ब्लू ट्राउजर/स्कर्ट, सफेद शर्ट, टाई और काले जूते।\n• शुक्र (स्पोर्ट्स): हाउस टी-शर्ट और सफेद ट्रैक पैंट।\n• सर्दी: नेवी ब्लू ब्लेज़र।`,
        hinglish: `**School Uniform Guidelines:**\n• Mon–Thu: Navy blue trousers/skirt, white shirt, school tie aur black shoes.\n• Friday (Sports): House T-shirt, white track pants aur sneakers.\n• Winter: Navy blue blazer/sweater mandatory.`,
        english: `**Uniform Policy:**\n• Mon–Thu: Navy blue trousers/skirt, white shirt, tie & black shoes.\n• Friday (Sports): House T-shirt, white track pants & sneakers.\n• Winter: Navy blue blazer.`
      });
    }

    // Q. Facilities & Library
    if (/\b(facility|facilities|lab|labs|computer|library|sports|ground|playground|smart\s*class|canteen|suvidha)\b|सुविधा|प्रयोगशाला/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `परिसर सुविधाएं: कंप्यूटर एवं AI लैब, विज्ञान प्रयोगशालाएं (Physics/Chemistry/Bio), 10,000+ पुस्तकों की डिजिटल लाइब्रेरी, स्पोर्ट्स कॉम्प्लेक्स और स्मार्ट क्लासरूम।`,
        hinglish: `**Campus Facilities:** High-speed AI & Computer Labs, Science Labs (Physics/Chem/Bio), 10,000+ books Digital Library, Sports Complex aur Smart Classrooms available hain.`,
        english: `**Campus Facilities:** Computer & AI Labs, Physics/Chemistry/Biology Labs, 10,000+ Volume Digital Library, Sports Complex, and Smart Classrooms.`
      });
    }

    // R. School Contact, Name, Motto, Location
    if (/\b(contact|phone|mobile|number|email|address|location|kahan|sampark|rabta|school\s*name|school\s*ka\s*naam)\b|رابطہ|संपर्क|पता|फोन/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `**${schoolName}**\nपता: ${address}\nहेल्पलाइन: ${phone}\nईमेल: ${email}\nकार्यालय समय: सोम–शनि 08:00 AM – 03:00 PM।`,
        urdu_script: `**${schoolName}**\nپتہ: ${address}\nفون: ${phone} | ای میل: ${email}`,
        hinglish: `**${schoolName}** (Session ${academicYear})\n• Address: ${address}\n• Phone: ${phone}\n• Email: ${email}\n• Office Hours: Mon–Sat 08:00 AM – 03:00 PM`,
        english: `**${schoolName}** (Session ${academicYear})\n• Address: ${address}\n• Phone: ${phone}\n• Email: ${email}\n• Office Hours: Mon–Sat 08:00 AM – 03:00 PM`
      });
    }

    // S. Academic Encyclopedia & Study Assistant (Science, Maths, Coding, Grammar, GK)
    const knowledgeAns = tryKnowledgeReply(cleanMessage, lang);
    if (knowledgeAns) return knowledgeAns;

    // T. Capabilities / Help / Bot Identity
    if (/\b(help|madad|what\s*can\s*you\s*do|who\s*are\s*you|tum\s*kaun|aap\s*kaun|capabilities|features)\b/i.test(norm)) {
      return pickLang(lang, {
        hindi_script: `मैं ${schoolName} का मल्टी-लैंग्वेज AI असिस्टेंट हूँ! मुझसे पूछें:\n• उपस्थिति, बकाया फीस, होमवर्क, परीक्षा, बस रूट व नोटिस\n• गणित हल (जैसे \`25 * 48\`, \`15% of 2000\`, पहाड़े)\n• अवकाश/TC आवेदन पत्र और विज्ञान/कोडिंग/व्याकरण के प्रश्न!`,
        hinglish: `Main ${schoolName} ka fast AI Assistant hoon! Aap mujhse pooch sakte hain:\n1. **School Live Data:** Attendance, pending fees, homework, exams, notices, holidays, bus drivers & teachers\n2. **Instant Math Calculator:** \`25 * 48\`, \`20% of 1500\`, \`sqrt 144\`, \`12 ka table\`\n3. **Applications:** Leave ya TC letter format\n4. **Study & Coding:** Science, Maths formulas, HTML/JS/Python, Grammar & GK!`,
        english: `I am the ${schoolName} Smart Assistant! Here is what I can answer instantly:\n1. **Live School Records:** Attendance, fee balance, homework, exams, notices, holidays, bus routes & faculty\n2. **Instant Math Solver:** Arithmetic, \`20% of 1500\`, \`sqrt 144\`, multiplication tables\n3. **School Letters:** Leave, TC, and fee concession templates\n4. **Study & Coding Help:** Science, Math formulas, HTML/JS/Python, Grammar & GK!`
      });
    }

    // U. Casual Courtesy / Thanks / Status / Affirmation
    if (/\b(kaise\s*ho|haal|chaal|how\s*are\s*you|fine|mast|thank|thanks|dhanyawad|shukriya|okay|ok|theek|sahi|bye|alvida|khuda\s*hafiz)\b/i.test(norm)) {
      if (/\b(bye|alvida|khuda\s*hafiz)\b/i.test(norm)) {
        return pickLang(lang, {
          hinglish: `Alvida! Jab bhi school ya padhai se judi koi jankari chahiye ho, bejhijhak yahan message karein!`,
          english: `Goodbye! Reach out anytime you need help with school updates or study questions.`
        });
      }
      return pickLang(lang, {
        hindi_script: `मैं बिल्कुल ठीक हूँ, धन्यवाद! बताइए आज मैं आपकी क्या सहायता कर सकता हूँ?`,
        urdu_script: `میں بالکل ٹھیک ہوں، شکریہ! بتائیں آج آپ کی کیا مدد کر سکتا ہوں؟`,
        hinglish: `Main bilkul theek aur ready hoon, shukriya! Bataiye aapko school records, math calculation, study topic ya kisi bhi topic par kya madad chahiye?`,
        english: `I'm doing great, thank you! What can I help you look up or solve today?`
      });
    }

    // V. Fast General Web Encyclopedia Lookup for open-world topics (only if NOT a school person/query)
    if (!matchedChild && !matchedTeacher && !SCHOOL_DOMAIN_GUARD_RX.test(cleanMessage)) {
      const webAns = await tryGeneralWebKnowledge(cleanMessage, lang);
      if (webAns) return webAns;
    }

    // W. Smart Honest Contextual Fallback (Never hallucinates unrelated topics)
    const quotedTopic = cleanMessage.length > 60 ? `${cleanMessage.slice(0, 60)}...` : cleanMessage;
    return pickLang(lang, {
      hindi_script: `आपका प्रश्न "${quotedTopic}" प्राप्त हुआ। मैं तुरंत लाइव स्कूल डेटा (छात्र उपस्थिति/अनुपस्थिति, फीस, होमवर्क, परीक्षा, नोटिस, बस रूट), गणित कैलकुलेशन, और अध्ययन प्रश्नों का उत्तर दे सकता हूँ — कृपया थोड़ा स्पष्ट लिखें।`,
      urdu_script: `آپ کا سوال "${quotedTopic}" موصول ہوا۔ میں حاضری، فیس، ہوم ورک، امتحانات، نوٹس، ٹرانسپورٹ اور حساب کتاب کے فوری جواب دے سکتا ہوں — براہ کرم تھوڑی وضاحت کے ساتھ پوچھیں۔`,
      hinglish: `Aapka sawal "${quotedTopic}" clear nahi ho paya — kya aap kisi student (jaise *"kasim khan ki attendance"* ya *"Aarav ki fees"*), campus summary, math calculation, ya kisi subject topic ke baare me pooch rahe hain? Thoda specific likhein, turant sahi jawab milega!`,
      english: `I received "${quotedTopic}", though I want to make sure I give you the exact answer. Are you asking about a student/teacher (e.g., *"Kasim Khan attendance"*), pending fees, notices, transport routes, math, or a general topic? Please clarify briefly!`
    });
  } catch (err) {
    logger.error('generateSmartSchoolReply error:', err.message);
    return 'SchoolSphere assistant encountered a temporary issue. Please ask your question again.';
  }
};

/**
 * Fast Multilingual AI Auto-Reply Service for SchoolSphere
 */
export const triggerSmartAutoReply = async ({ senderUser, receiverId, message, conversationId }) => {
  try {
    const receiver = await User.findById(receiverId);
    if (!receiver) return null;

    const rawMessage = (message || '').trim();

    let io = null;
    try {
      io = getIO();
    } catch (_) {}

    if (io) {
      io.in(conversationId).emit('typing', conversationId);
      io.in(`user:${senderUser._id}`).emit('typing', conversationId);
    }

    const recentChats = await Chat.find({ conversationId })
      .sort({ createdAt: -1 })
      .limit(6)
      .lean()
      .catch(() => []);
    recentChats.reverse();

    const historyContext = recentChats
      .map((c) => `${c.senderId?.toString() === senderUser._id.toString() ? 'User' : 'Assistant'}: ${c.message}`)
      .join('\n');

    const replyText = await generateSmartSchoolReply({
      rawMessage,
      senderUser,
      historyContext,
      channel: 'chat',
      receiver
    });

    const autoMsg = await Chat.create({
      senderId: receiver._id,
      receiverId: senderUser._id,
      message: replyText,
      senderRole: receiver.role,
      conversationId,
      isRead: false
    });

    const populatedReply = await Chat.findById(autoMsg._id)
      .populate('senderId', 'name profileImage role')
      .populate('receiverId', 'name profileImage role');

    if (io) {
      io.in(conversationId).emit('stop_typing', conversationId);
      io.in(`user:${senderUser._id}`).emit('stop_typing', conversationId);

      io.in(conversationId).emit('message_received', populatedReply);
      io.in(`user:${senderUser._id}`).emit('message_received', populatedReply);
      io.in(`user:${senderUser._id}`).emit('notification_received', {
        type: 'chat',
        from: receiver._id,
        message: replyText,
        conversationId
      });
    }

    return populatedReply;
  } catch (err) {
    logger.error('triggerSmartAutoReply error:', err.message);
    return null;
  }
};
