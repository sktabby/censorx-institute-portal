import { jsPDF } from "jspdf";
import { FROM, LEFT, MUTED, PAGE_BOTTOM, TEAL, TEAL_DARK, WIDTH, createPen } from "./pdfPage";

/**
 * "CensorX for Schools": what the school, parents and children get. Keep every line true to what
 * the app does today.
 */
type Pair = readonly [string, string];

const INTRO = [
  "Students study on their phones at home. The same phone that opens their notes can also show them something they were never meant to see.",
  "We can't clean up the whole internet, and we can't take it away from them. But we can put protection between the child and the harm. That is what CensorX does.",
];
const SCHOOL_GETS = [
  "One activation code for each student, arranged by class",
  "A school portal showing who has started and who needs a reminder",
  "Codes you can download again at any time",
  "Students can be added during the year",
  "The same codes keep working when you renew",
  "Setup help from our team",
];
const PARENTS = [
  "An alert when messages look harmful",
  "A short daily update and a weekly report",
  "A notice if protection is turned off",
  "A private PIN to control the protection settings",
];
const PROTECTION: Pair[] = [
  ["Images and videos", "Blurs unsafe ones on the screen, usually within moments. Works offline too."],
  ["Text messages", "Looks for bullying and threats, including in Hinglish and slang."],
  ["Websites", "Blurs listed adult websites, even in private browsing."],
  ["Reels and Shorts", "Parents can set a daily limit or block them fully."],
];
const APPS: Pair[] = [
  ["Text messages", "WhatsApp, Instagram, Snapchat, Telegram, Messenger, Discord, Signal, SMS apps and more."],
  ["Images and videos", "Instagram, YouTube, Facebook, Snapchat, WhatsApp, Telegram, ShareChat, Moj, Josh, Chrome and other popular browsers, phone galleries and more."],
  ["Never checked", "Banking and payment apps."],
];
const CHILD = [
  "Their phone and apps work as usual",
  "Jaru, a friendly puppy in the app, shares kind words and tips",
  "A star for each protected day",
  "They always know CensorX is there. It is never a secret",
];
const PRIVACY = [
  "Messages, images and videos are checked on the phone and never uploaded",
  "Parents see the type of concern, the app and the time, not the chat",
  "The school sees only the student's name, class and code status",
];
const STEPS = [
  "You share your classes and number of students.",
  "We set up your portal and prepare the codes.",
  "You give one code to each family, with parent consent.",
  "Parents enter the code in CensorX on their own phone.",
  "They connect the child's phone and allow the permissions there.",
  "If the child uses the parent's phone, parents can protect that phone too, from Add child device.",
];
/** For teachers to explain to parents, for example in a parents' meeting. */
const AWARENESS = [
  "Harmful content can reach a child even when they are not looking for it.",
  "Many children stay silent because they fear blame or losing their phone.",
  "Notice changes: sudden quietness, poor sleep, hiding the screen, or avoiding school.",
  "If something happens, stay calm and listen first. It is not the child's fault.",
  "Talk to your child before installing CensorX. Tell them it is for safety, not spying.",
  "Set simple rules together, like no phone during meals or at bedtime.",
  "Keep CensorX on, and don't share your PIN with your child.",
  "For serious threats, save the proof. Call Childline on 1098 or report at cybercrime.gov.in.",
];
const LIMITS = [
  "Works on Android phones only for now. An iPhone app is on the way",
  "Images and videos are checked on Android 11 or newer",
  "No system is perfect. It can miss something, or blur something safe",
  "One or two mild messages may not send an alert",
  "A student can turn it off or remove it. Parents are told when protection stops",
  "It protects only the phone it is installed on",
];
const CLOSING = "CensorX does not replace a caring parent or teacher. It helps them notice sooner.";

const SIZE = 10;
const LEADING = 1.35;
const NAME_WIDTH = 140;

/** Draws the document on the current (empty) page of `doc`, adding pages as needed. No footer. */
export function drawSchoolDocument(doc: jsPDF, logo: string | null) {
  const { wrap, write, rule, header } = createPen(doc);
  let y = 0;

  const heightOf = (text: string, width: number) => wrap(text, SIZE, "normal", width).length * SIZE * LEADING;

  /** A heading and its content, kept together on one page. */
  function section(title: string, contentHeight: number, draw: () => void) {
    if (y + 22 + contentHeight > PAGE_BOTTOM) {
      doc.addPage();
      y = 48;
    }
    write(title, LEFT, y, { size: 13, style: "bold", color: TEAL_DARK });
    y += 22;
    draw();
    y += 15;
  }

  /** A plain list: "-" points, or 1. 2. 3. when `numbered`. */
  function list(title: string, items: string[], numbered = false) {
    const width = WIDTH - 18;
    const height = items.reduce((sum, item) => sum + heightOf(item, width) + 4.5, 0);
    section(title, height, () => {
      items.forEach((item, index) => {
        if (numbered) {
          write(`${index + 1}.`, LEFT, y, { size: SIZE, style: "bold", color: TEAL });
        } else {
          doc.setFillColor(TEAL);
          doc.circle(LEFT + 3, y + 4.6, 1.6, "F");
        }
        y += write(item, LEFT + 18, y, { size: SIZE, width, leading: LEADING }) + 4.5;
      });
    });
  }

  /** Name on the left, meaning on the right, with a thin line between rows. */
  function rows(title: string, items: Pair[]) {
    const width = WIDTH - NAME_WIDTH;
    const height = items.reduce((sum, [, detail]) => sum + heightOf(detail, width) + 12, 0);
    section(title, height, () => {
      items.forEach(([name, detail], index) => {
        write(name, LEFT, y, { size: SIZE, style: "bold" });
        y += write(detail, LEFT + NAME_WIDTH, y, { size: SIZE, width, leading: LEADING }) + 4;
        if (index < items.length - 1) rule(y);
        y += 8;
      });
    });
  }

  header("SCHOOL GUIDE", "What you get", logo);
  y = 122;
  y += write("Safer phones for your students", LEFT, y, { size: 22, style: "bold", color: TEAL_DARK }) + 6;
  y += write("Peace of mind for parents, and very little work for your staff.", LEFT, y, { size: 11.5, color: MUTED }) + 16;
  INTRO.forEach((text) => {
    y += write(text, LEFT, y, { size: SIZE, width: WIDTH, leading: 1.45 }) + 6;
  });
  y += 12;

  list("What the school gets", SCHOOL_GETS);
  list("What parents get", PARENTS);
  list("What the child will experience", CHILD);
  rows("How CensorX protects", PROTECTION);
  rows("Apps covered", APPS);
  list("Privacy", PRIVACY);
  list("How it starts", STEPS, true);
  list("Awareness points for parents", AWARENESS, true);
  list("Limitations", LIMITS);

  const closingHeight = wrap(CLOSING, 11, "italic", WIDTH).length * 11 * 1.5;
  if (y + closingHeight <= PAGE_BOTTOM) write(CLOSING, LEFT, y + 4, { size: 11, style: "italic", color: TEAL, width: WIDTH, leading: 1.5 });
}

/** The document on its own, as a separate PDF. */
export function renderSchoolDocumentPdf(logo: string | null): Blob {
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  doc.setProperties({ title: FROM.product, author: FROM.name, subject: "What the school, parents and children get" });
  drawSchoolDocument(doc, logo);
  createPen(doc).footers();
  return doc.output("blob");
}
