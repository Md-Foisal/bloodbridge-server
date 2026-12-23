import type { BloodGroup } from "../src/app/utils/constants.js";

// sample people, hospitals and messages for the demo database

export type Person = { name: string; gender: "men" | "women"; bloodGroup: BloodGroup; district: string };

// blood groups roughly follow how common they are in bangladesh, every group is there
export const people: Person[] = [
  { name: "Rafiqul Islam", gender: "men", bloodGroup: "B+", district: "Dhaka" },
  { name: "Shamima Akter", gender: "women", bloodGroup: "O+", district: "Dhaka" },
  { name: "Mehedi Hasan", gender: "men", bloodGroup: "A+", district: "Dhaka" },
  { name: "Nadia Sultana", gender: "women", bloodGroup: "AB+", district: "Dhaka" },
  { name: "Tanvir Hossain", gender: "men", bloodGroup: "O-", district: "Dhaka" },
  { name: "Sabrina Chowdhury", gender: "women", bloodGroup: "B+", district: "Gazipur" },
  { name: "Imran Kabir", gender: "men", bloodGroup: "O+", district: "Gazipur" },
  { name: "Jannatul Ferdous", gender: "women", bloodGroup: "A-", district: "Narayanganj" },
  { name: "Sajid Mahmud", gender: "men", bloodGroup: "B-", district: "Narayanganj" },
  { name: "Ayesha Siddiqua", gender: "women", bloodGroup: "O+", district: "Chattogram" },
  { name: "Kamrul Hasan", gender: "men", bloodGroup: "B+", district: "Chattogram" },
  { name: "Tasnim Rahman", gender: "women", bloodGroup: "A+", district: "Chattogram" },
  { name: "Abu Bakar Siddique", gender: "men", bloodGroup: "AB-", district: "Chattogram" },
  { name: "Rumana Yasmin", gender: "women", bloodGroup: "B+", district: "Cox's Bazar" },
  { name: "Shahriar Alam", gender: "men", bloodGroup: "O+", district: "Cumilla" },
  { name: "Moushumi Das", gender: "women", bloodGroup: "A+", district: "Cumilla" },
  { name: "Habibur Rahman", gender: "men", bloodGroup: "B+", district: "Sylhet" },
  { name: "Lamia Haque", gender: "women", bloodGroup: "O-", district: "Sylhet" },
  { name: "Arnab Chakraborty", gender: "men", bloodGroup: "AB+", district: "Sylhet" },
  { name: "Fahmida Nasrin", gender: "women", bloodGroup: "B-", district: "Moulvibazar" },
  { name: "Mostafizur Rahman", gender: "men", bloodGroup: "O+", district: "Rajshahi" },
  { name: "Sharmin Sultana", gender: "women", bloodGroup: "A+", district: "Rajshahi" },
  { name: "Nazmul Huda", gender: "men", bloodGroup: "B+", district: "Bogura" },
  { name: "Afsana Mimi", gender: "women", bloodGroup: "O+", district: "Bogura" },
  { name: "Saiful Islam", gender: "men", bloodGroup: "A-", district: "Khulna" },
  { name: "Tahmina Begum", gender: "women", bloodGroup: "B+", district: "Khulna" },
  { name: "Riyad Hasan", gender: "men", bloodGroup: "O+", district: "Jashore" },
  { name: "Nusrat Faria", gender: "women", bloodGroup: "AB+", district: "Jashore" },
  { name: "Golam Mostafa", gender: "men", bloodGroup: "B+", district: "Barishal" },
  { name: "Sadia Afrin", gender: "women", bloodGroup: "O+", district: "Barishal" },
  { name: "Jubayer Ahmed", gender: "men", bloodGroup: "A+", district: "Patuakhali" },
  { name: "Rokeya Khatun", gender: "women", bloodGroup: "B-", district: "Rangpur" },
  { name: "Ashraful Alam", gender: "men", bloodGroup: "O+", district: "Rangpur" },
  { name: "Mahfuza Akter", gender: "women", bloodGroup: "A+", district: "Dinajpur" },
  { name: "Sourav Saha", gender: "men", bloodGroup: "B+", district: "Mymensingh" },
  { name: "Israt Jahan", gender: "women", bloodGroup: "O+", district: "Mymensingh" },
  { name: "Zahid Hasan", gender: "men", bloodGroup: "AB-", district: "Tangail" },
  { name: "Mithila Roy", gender: "women", bloodGroup: "A-", district: "Faridpur" },
  { name: "Rakibul Hasan", gender: "men", bloodGroup: "O-", district: "Noakhali" },
  { name: "Farhana Yasmin", gender: "women", bloodGroup: "B+", district: "Pabna" },
];

// the three accounts shown to examiners
export const demoPeople = {
  admin: { name: "Mahbub Alam", gender: "men", bloodGroup: "O+", district: "Dhaka" },
  volunteer: { name: "Farzana Haque", gender: "women", bloodGroup: "A+", district: "Dhaka" },
  donor: { name: "Tahsin Rahman", gender: "men", bloodGroup: "B+", district: "Dhaka" },
} as const satisfies Record<string, Person>;

export const hospitals: Record<string, Array<{ name: string; address: string }>> = {
  Dhaka: [
    { name: "Dhaka Medical College Hospital", address: "Secretariat Rd, Bakshibazar, Dhaka" },
    { name: "BIRDEM General Hospital", address: "122 Kazi Nazrul Islam Ave, Shahbag, Dhaka" },
    { name: "Square Hospital", address: "18/F Bir Uttam Qazi Nuruzzaman Sarak, Panthapath, Dhaka" },
    { name: "National Institute of Cardiovascular Diseases", address: "Sher-e-Bangla Nagar, Dhaka" },
    { name: "Kurmitola General Hospital", address: "Airport Rd, Dhaka Cantonment, Dhaka" },
    { name: "Dhaka Shishu Hospital", address: "Sher-e-Bangla Nagar, Agargaon, Dhaka" },
    { name: "Holy Family Red Crescent Medical College Hospital", address: "1 Eskaton Garden Rd, Dhaka" },
  ],
  Gazipur: [{ name: "Shaheed Tajuddin Ahmad Medical College Hospital", address: "Hospital Rd, Gazipur Sadar" }],
  Narayanganj: [{ name: "Narayanganj 300 Bed Hospital", address: "Khanpur, Narayanganj" }],
  Chattogram: [
    { name: "Chattogram Medical College Hospital", address: "57 K.B. Fazlul Kader Rd, Panchlaish, Chattogram" },
    { name: "Chattogram Maa O Shishu Hospital", address: "Agrabad Access Rd, Chattogram" },
  ],
  "Cox's Bazar": [{ name: "Cox's Bazar Sadar Hospital", address: "Hospital Rd, Cox's Bazar" }],
  Cumilla: [{ name: "Cumilla Medical College Hospital", address: "Kuchaitoli, Cumilla" }],
  Sylhet: [{ name: "Sylhet MAG Osmani Medical College Hospital", address: "Medical College Rd, Kajolshah, Sylhet" }],
  Rajshahi: [{ name: "Rajshahi Medical College Hospital", address: "Medical College Rd, Laxmipur, Rajshahi" }],
  Bogura: [{ name: "Shaheed Ziaur Rahman Medical College Hospital", address: "Silimpur, Bogura" }],
  Khulna: [{ name: "Khulna Medical College Hospital", address: "KDA Avenue, Boyra, Khulna" }],
  Jashore: [{ name: "Jashore 250 Bed General Hospital", address: "Ghop, Jashore" }],
  Barishal: [{ name: "Sher-e-Bangla Medical College Hospital", address: "Band Rd, Alekanda, Barishal" }],
  Rangpur: [{ name: "Rangpur Medical College Hospital", address: "Dhap, Rangpur" }],
  Mymensingh: [{ name: "Mymensingh Medical College Hospital", address: "Charpara, Mymensingh" }],
  Faridpur: [{ name: "Faridpur Medical College Hospital", address: "Goalchamot, Faridpur" }],
  Noakhali: [{ name: "Noakhali 250 Bed General Hospital", address: "Maijdee Court, Noakhali" }],
};

// m / f so the message fits the person
// every other district gets its government district hospital, named the way they are usually called
export function hospitalsIn(district: string): Array<{ name: string; address: string }> {
  if (hospitals[district]) return hospitals[district];
  const sum = [...district].reduce((n, ch) => n + ch.charCodeAt(0), 0);
  const name = sum % 2 ? `${district} 250 Bed General Hospital` : `${district} Sadar Hospital`;
  return [{ name, address: `Hospital Road, ${district} Sadar, ${district}` }];
}

export const recipients: Array<[string, "m" | "f"]> = [
  ["Abdul Malek", "m"], ["Rahima Khatun", "f"], ["Jamal Uddin", "m"], ["Nurjahan Begum", "f"], ["Sirajul Islam", "m"],
  ["Hasina Akter", "f"], ["Abdur Rob", "m"], ["Anwara Begum", "f"], ["Mizanur Rahman", "m"], ["Shefali Rani Das", "f"],
  ["Delwar Hossain", "m"], ["Kulsum Akter", "f"], ["Monir Hossain", "m"], ["Parvin Sultana", "f"], ["Shahidul Islam", "m"],
  ["Ruksana Parvin", "f"], ["Babul Mia", "m"], ["Laila Arjumand", "f"], ["Nazrul Islam", "m"], ["Minara Begum", "f"],
  ["Ripon Sarkar", "m"], ["Sumi Akter", "f"], ["Altaf Hossain", "m"], ["Nasrin Jahan", "f"], ["Fazlul Karim", "m"],
  ["Shila Rani Saha", "f"], ["Yusuf Ali", "m"], ["Morjina Khatun", "f"], ["Rezaul Karim", "m"], ["Tania Afroz", "f"],
];

// {name} is the recipient's first name. "any" fits both
export const messages: Array<[string, "m" | "f" | "any"]> = [
  ["My father {name} is having a bypass surgery. The doctor asked us to arrange 2 bags before the operation.", "m"],
  ["My mother {name} lost a lot of blood after a fall at home. She is in the ICU and needs blood today.", "f"],
  ["{name} is going through a caesarean delivery. The hospital asked for one bag as a backup.", "f"],
  ["{name} is on chemotherapy and her hemoglobin dropped to 6. Doctors want one bag before the next cycle.", "f"],
  ["My uncle {name} has a kidney operation. We already have one donor and need one more.", "m"],
  ["Planned hip replacement for my grandmother {name}. Two units needed, one already arranged.", "f"],
  ["{name} has thalassemia and needs blood every month. This month our usual donor is sick, please help.", "any"],
  ["Dengue patient, platelet count is falling fast. {name} needs a fresh donor, the hospital will separate the platelets.", "any"],
  ["{name} is a dialysis patient with low hemoglobin. Please come if you can, we will arrange transport.", "any"],
  ["Road accident patient with a leg fracture, surgery is fixed. {name} needs blood before noon.", "any"],
  ["{name} had heavy bleeding from a stomach ulcer. The doctor said a transfusion is needed as soon as possible.", "any"],
  ["Gallbladder operation for {name} is scheduled. The surgeon asked for one bag to be ready, please contact if you can come.", "any"],
];

// sample inbox for the admin: mixed topics, a few already handled (daysAgo sets the order)
export const contactMessages = [
  { name: "Lena Fischer", email: "lena.fischer@gmail.com", topic: "donating", handled: false, daysAgo: 0.2,
    message: "I visited Dhaka for three weeks last spring. Can I still donate, or do I have to wait a while after travelling?" },
  { name: "Daniel Okafor", email: "daniel.okafor@outlook.com", topic: "request", handled: false, daysAgo: 1,
    message: "I posted a request for my father yesterday but I typed the wrong hospital. I edited it, will donors see the new address?" },
  { name: "Priya Nair", email: "priya.nair@yahoo.com", topic: "site", handled: false, daysAgo: 3,
    message: "The map on the home page is lovely. On my phone the blood group chips are a little small to tap, just letting you know." },
  { name: "Mateo García", email: "mateo.garcia@gmail.com", topic: "other", handled: true, daysAgo: 8,
    message: "Our student club would like to run a donation drive with you next month. Who is the best person to talk to?" },
  { name: "Aisha Rahman", email: "aisha.rahman@gmail.com", topic: "donating", handled: true, daysAgo: 15,
    message: "I donated through a request last week. Thank you for making it so easy to find someone who needed my group." },
  { name: "Tom Becker", email: "tom.becker@proton.me", topic: "site", handled: true, daysAgo: 27,
    message: "How do I change my district on my profile? I moved for work and want to show up in the right searches." },
];

export const cardTypes = ["BKASH-BKash", "NAGAD-Nagad", "VISA-Dutch Bangla", "MASTER-BRAC Bank", "DBBLMOBILEB-Dbbl Mobile Banking", "ROCKET-Rocket"];
export const fundAmounts = [200, 300, 500, 500, 500, 1000, 1000, 1000, 1500, 2000, 2500, 3000, 5000];

// name parts for the extra donors spread over the whole country (for the coverage map)
export const firstNames = {
  men: ["Ahsan", "Biplob", "Delowar", "Emon", "Faisal", "Hasan", "Iqbal", "Jahid", "Kawsar", "Liton", "Mamun", "Nayeem", "Obaidul", "Parvez", "Rashed", "Sohel", "Tarek", "Ujjal", "Wasim", "Yeasin"],
  women: ["Anika", "Beauty", "Dilruba", "Eshita", "Fatema", "Habiba", "Ishrat", "Jesmin", "Kaniz", "Lipi", "Marufa", "Nabila", "Orpa", "Popy", "Rifat", "Sanjida", "Tamanna", "Urmi", "Wahida", "Zakia"],
};
export const lastNames = ["Ahmed", "Akter", "Alam", "Biswas", "Chowdhury", "Hossain", "Islam", "Khan", "Mia", "Molla", "Rahman", "Sarkar", "Sheikh", "Talukder", "Uddin"];
// rough share of each group in bangladesh, negatives bumped a little so they show on the map
export const groupWeights: Array<[BloodGroup, number]> = [
  ["B+", 28], ["O+", 27], ["A+", 20], ["AB+", 9], ["O-", 4], ["A-", 4], ["B-", 5], ["AB-", 3],
];
