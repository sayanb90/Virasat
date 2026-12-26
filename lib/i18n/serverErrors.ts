/**
 * legaCrypt - The server's error sentences, for the pages a family sees.
 *
 * The API answers errors in English. A page that speaks another language
 * looks the sentence up here, and shows the English if it is not listed.
 * tests/unit/i18n.test.ts checks that each sentence still exists in the
 * server's code, so rewording one there cannot quietly lose its translations.
 */

import type { LanguageCode } from "./languages";

type Translations = Record<Exclude<LanguageCode, "en">, string>;

export const SERVER_ERRORS: Record<string, Translations> = {
  "This link is no longer in use. Please ask the family for the newest email.": {
    de: "Dieser Link wird nicht mehr verwendet. Bitte fragen Sie die Familie nach der neuesten E-Mail.",
    es: "Este enlace ya no se usa. Pida a la familia el correo más reciente.",
    fr: "Ce lien n'est plus utilisé. Demandez à la famille l'e-mail le plus récent.",
    hi: "यह लिंक अब इस्तेमाल में नहीं है। कृपया परिवार से सबसे नया ईमेल माँगें।",
    pt: "Esta ligação já não é usada. Peça à família o e-mail mais recente.",
    it: "Questo link non è più in uso. Chieda alla famiglia l'e-mail più recente.",
  },
  "This is not the newest email. Please ask for it to be sent again.": {
    de: "Dies ist nicht die neueste E-Mail. Bitte lassen Sie sie sich noch einmal schicken.",
    es: "Este no es el correo más reciente. Pida que se lo envíen de nuevo.",
    fr: "Ce n'est pas l'e-mail le plus récent. Demandez qu'il vous soit renvoyé.",
    hi: "यह सबसे नया ईमेल नहीं है। कृपया उसे फिर से भेजने को कहें।",
    pt: "Este não é o e-mail mais recente. Peça que lho enviem de novo.",
    it: "Questa non è l'e-mail più recente. Chieda che Le venga inviata di nuovo.",
  },
  "This is not the newest email, so it cannot be used. Please look for a newer one.": {
    de: "Dies ist nicht die neueste E-Mail und kann nicht verwendet werden. Bitte suchen Sie nach einer neueren.",
    es: "Este no es el correo más reciente, así que no se puede usar. Busque uno más nuevo.",
    fr: "Ce n'est pas l'e-mail le plus récent, il ne peut donc pas être utilisé. Cherchez-en un plus récent.",
    hi: "यह सबसे नया ईमेल नहीं है, इसलिए इसका इस्तेमाल नहीं हो सकता। कृपया नया ईमेल खोजें।",
    pt: "Este não é o e-mail mais recente, por isso não pode ser usado. Procure um mais recente.",
    it: "Questa non è l'e-mail più recente, quindi non può essere usata. Ne cerchi una più recente.",
  },
  "The notes have already been sent to the family.": {
    de: "Die Notizen wurden bereits an die Familie geschickt.",
    es: "Las notas ya se han enviado a la familia.",
    fr: "Les notes ont déjà été envoyées à la famille.",
    hi: "नोट्स परिवार को पहले ही भेजे जा चुके हैं।",
    pt: "As notas já foram enviadas à família.",
    it: "Le note sono già state inviate alla famiglia.",
  },
  "This was never fully set up, so we cannot go on from this link.": {
    de: "Dies wurde nie vollständig eingerichtet. Deshalb geht es über diesen Link nicht weiter.",
    es: "Esto nunca se terminó de configurar, así que no podemos continuar desde este enlace.",
    fr: "Ceci n'a jamais été entièrement configuré, nous ne pouvons donc pas continuer avec ce lien.",
    hi: "इसकी तैयारी कभी पूरी नहीं हुई थी, इसलिए इस लिंक से आगे नहीं बढ़ा जा सकता।",
    pt: "Isto nunca foi totalmente configurado, por isso não podemos continuar a partir desta ligação.",
    it: "La configurazione non è mai stata completata, quindi non possiamo proseguire da questo link.",
  },
  "That link is not valid.": {
    de: "Dieser Link ist ungültig.",
    es: "Ese enlace no es válido.",
    fr: "Ce lien n'est pas valide.",
    hi: "यह लिंक सही नहीं है।",
    pt: "Essa ligação não é válida.",
    it: "Questo link non è valido.",
  },
  "Your notes have already been sent to your family.": {
    de: "Ihre Notizen wurden bereits an Ihre Familie geschickt.",
    es: "Sus notas ya se han enviado a su familia.",
    fr: "Vos notes ont déjà été envoyées à votre famille.",
    hi: "आपके नोट्स आपके परिवार को पहले ही भेजे जा चुके हैं।",
    pt: "As suas notas já foram enviadas à sua família.",
    it: "Le Sue note sono già state inviate alla Sua famiglia.",
  },
  "There is nothing to stop. This link may already have been used.": {
    de: "Es gibt nichts zu stoppen. Dieser Link wurde vielleicht schon verwendet.",
    es: "No hay nada que detener. Es posible que este enlace ya se haya usado.",
    fr: "Il n'y a rien à arrêter. Ce lien a peut-être déjà été utilisé.",
    hi: "रोकने के लिए कुछ नहीं है। हो सकता है यह लिंक पहले ही इस्तेमाल हो चुका हो।",
    pt: "Não há nada para parar. Esta ligação pode já ter sido usada.",
    it: "Non c'è nulla da bloccare. Questo link potrebbe essere già stato usato.",
  },
  "That code has expired. Please ask for a new one.": {
    de: "Dieser Code ist abgelaufen. Bitte fordern Sie einen neuen an.",
    es: "Ese código ha caducado. Pida uno nuevo.",
    fr: "Ce code a expiré. Demandez-en un nouveau.",
    hi: "यह कोड अब काम नहीं करेगा। कृपया नया कोड माँगें।",
    pt: "Esse código expirou. Peça um novo.",
    it: "Questo codice è scaduto. Ne richieda uno nuovo.",
  },
  "Too many wrong codes. Please ask for a new one.": {
    de: "Zu viele falsche Codes. Bitte fordern Sie einen neuen an.",
    es: "Demasiados códigos incorrectos. Pida uno nuevo.",
    fr: "Trop de codes erronés. Demandez-en un nouveau.",
    hi: "बहुत बार ग़लत कोड डाला गया। कृपया नया कोड माँगें।",
    pt: "Demasiados códigos errados. Peça um novo.",
    it: "Troppi codici errati. Ne richieda uno nuovo.",
  },
  "Please enter the six numbers from the email.": {
    de: "Bitte geben Sie die sechs Ziffern aus der E-Mail ein.",
    es: "Escriba las seis cifras del correo.",
    fr: "Saisissez les six chiffres de l'e-mail.",
    hi: "कृपया ईमेल में दिए गए छह अंक डालें।",
    pt: "Escreva os seis algarismos do e-mail.",
    it: "Inserisca le sei cifre dell'e-mail.",
  },
  "That code is not right. Please check the email and try again.": {
    de: "Dieser Code stimmt nicht. Bitte sehen Sie in der E-Mail nach und versuchen Sie es noch einmal.",
    es: "Ese código no es correcto. Compruebe el correo e inténtelo de nuevo.",
    fr: "Ce code n'est pas correct. Vérifiez l'e-mail et réessayez.",
    hi: "यह कोड सही नहीं है। कृपया ईमेल देखकर फिर कोशिश करें।",
    pt: "Esse código não está certo. Verifique o e-mail e tente novamente.",
    it: "Questo codice non è corretto. Controlli l'e-mail e riprovi.",
  },
  "This link is not complete.": {
    de: "Dieser Link ist unvollständig.",
    es: "Este enlace no está completo.",
    fr: "Ce lien est incomplet.",
    hi: "यह लिंक अधूरा है।",
    pt: "Esta ligação não está completa.",
    it: "Questo link non è completo.",
  },
  "We could not find that recovery.": {
    de: "Wir konnten diese Wiederherstellung nicht finden.",
    es: "No hemos encontrado esa recuperación.",
    fr: "Nous n'avons pas trouvé cette récupération.",
    hi: "हमें वह प्रक्रिया नहीं मिली।",
    pt: "Não encontrámos essa recuperação.",
    it: "Non abbiamo trovato questo recupero.",
  },
  "We have already sent several codes. Please use the newest one. If it no longer works, wait a few hours and ask again.": {
    de: "Wir haben schon mehrere Codes geschickt. Bitte verwenden Sie den neuesten. Wenn er nicht mehr funktioniert, warten Sie ein paar Stunden und fordern Sie dann einen neuen an.",
    es: "Ya hemos enviado varios códigos. Use el más reciente. Si ya no funciona, espere unas horas y pida otro.",
    fr: "Nous avons déjà envoyé plusieurs codes. Utilisez le plus récent. S'il ne fonctionne plus, attendez quelques heures et demandez-en un autre.",
    hi: "हम पहले ही कई कोड भेज चुके हैं। कृपया सबसे नया कोड इस्तेमाल करें। अगर वह काम न करे, तो कुछ घंटे रुककर फिर से माँगें।",
    pt: "Já enviámos vários códigos. Use o mais recente. Se já não funcionar, espere algumas horas e peça outro.",
    it: "Abbiamo già inviato diversi codici. Usi il più recente. Se non funziona più, aspetti qualche ora e ne chieda un altro.",
  },
  "Too many wrong codes have been entered. For safety, please wait a few hours, then ask for a new code.": {
    de: "Es wurden zu viele falsche Codes eingegeben. Bitte warten Sie zur Sicherheit ein paar Stunden und fordern Sie dann einen neuen Code an.",
    es: "Se han escrito demasiados códigos incorrectos. Por seguridad, espere unas horas y después pida un código nuevo.",
    fr: "Trop de codes erronés ont été saisis. Par sécurité, attendez quelques heures, puis demandez un nouveau code.",
    hi: "बहुत बार ग़लत कोड डाले गए हैं। सुरक्षा के लिए कृपया कुछ घंटे रुकें, फिर नया कोड माँगें।",
    pt: "Foram escritos demasiados códigos errados. Por segurança, espere algumas horas e depois peça um código novo.",
    it: "Sono stati inseriti troppi codici errati. Per sicurezza, aspetti qualche ora, poi chieda un nuovo codice.",
  },
  "We could not save this just now. Please try again in a few minutes.": {
    de: "Wir konnten das gerade nicht speichern. Bitte versuchen Sie es in ein paar Minuten noch einmal.",
    es: "No hemos podido guardar esto ahora. Inténtelo de nuevo dentro de unos minutos.",
    fr: "Nous n'avons pas pu enregistrer cela pour le moment. Réessayez dans quelques minutes.",
    hi: "हम इसे अभी सहेज नहीं पाए। कृपया कुछ मिनट बाद फिर कोशिश करें।",
    pt: "Não conseguimos guardar isto agora. Tente novamente dentro de alguns minutos.",
    it: "Non siamo riusciti a salvare in questo momento. Riprovi tra qualche minuto.",
  },
};

export function serverError(lang: LanguageCode, sentence: string): string {
  return lang === "en" ? sentence : (SERVER_ERRORS[sentence]?.[lang] ?? sentence);
}
