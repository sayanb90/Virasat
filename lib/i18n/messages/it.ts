import type { Messages } from "./en";

/** Italian. Formal address (Lei). Not yet read by a native speaker: see ../languages.ts. */
export const it: Messages = {
  "hello": "Buongiorno {name},",
  "hello.nobody": "Buongiorno,",
  "button.safe": "Sto bene",

  "ladder.gentle.subject": "Un saluto da legaCrypt",
  "ladder.gentle.opening": "È da un po' che non abbiamo Sue notizie: questo è solo un saluto.",
  "ladder.urgent.subject": "Ci faccia sapere che sta bene",
  "ladder.urgent.opening": "Le abbiamo scritto alcune volte senza ricevere risposta, quindi ci riproviamo.",
  "ladder.critical.subject": "Non abbiamo ancora Sue notizie",
  "ladder.critical.opening": "Non siamo riusciti a contattarLa e non vogliamo consegnare nulla per errore.",
  "ladder.action": "Basta aprire legaCrypt e toccare <q>Sto bene</q>. Ci vuole un attimo, poi non La disturberemo più.",
  "ladder.days.one": "Se non avremo Sue notizie entro domani, chiederemo alle persone che ha scelto di verificare come sta.",
  "ladder.days.many": "Se non avremo Sue notizie nei prossimi {days} giorni, chiederemo alle persone che ha scelto di verificare come sta.",
  "ladder.days.none": "A breve chiederemo alle persone che ha scelto di verificare come sta.",

  "concern.subject": "Ci faccia sapere che sta bene",
  "concern.changed": "Qualcosa è cambiato nel conto con cui viene pagato legaCrypt, e vorremmo essere sicuri che Lei stia bene.",
  "concern.action": "Basta aprire legaCrypt e toccare <q>Sto bene</q>. Ciò che ha salvato resta al sicuro, qualunque cosa accada con il pagamento.",

  "code.signup.subject": "Il Suo codice legaCrypt",
  "code.signup.why": "Ecco il codice per confermare il Suo indirizzo e-mail e completare la configurazione di legaCrypt.",
  "code.new-device.subject": "Il Suo codice legaCrypt per un nuovo telefono",
  "code.new-device.why": "Qualcuno sta accedendo al Suo account legaCrypt da un nuovo telefono. Se è Lei, ecco il codice.",
  "code.reset.subject": "Il Suo codice legaCrypt per cambiare la password",
  "code.reset.why": "Ecco il codice per scegliere una nuova password di legaCrypt sul Suo telefono.",
  "code.recover.subject": "Il Suo codice legaCrypt per recuperare l'account",
  "code.recover.why": "Ecco il codice per iniziare a recuperare il Suo account legaCrypt con il Recovery Kit.",
  "code.confirm.subject": "Il Suo codice legaCrypt",
  "code.confirm.why": "Ecco il codice per completare ciò che ha iniziato sulla pagina di legaCrypt.",
  "code.billing.subject": "Il Suo codice legaCrypt per la pagina dei piani",
  "code.billing.why": "Questo è il codice per vedere e modificare il Suo piano legaCrypt sul nostro sito.",
  "code.valid": "Il codice è valido per 10 minuti. Nessuno di legaCrypt glielo chiederà mai.",
  "code.ignore": "Se non l'ha richiesto Lei, può ignorare questa e-mail. Non cambierà nulla.",

  "registered.subject": "Ha già un account legaCrypt",
  "registered.tried": "Qualcuno ha provato a creare un nuovo account legaCrypt con questo indirizzo e-mail. Ne ha già uno, quindi non è stato creato nulla di nuovo.",
  "registered.signin": "Per rientrare, apra legaCrypt e acceda. Se ha dimenticato la password, scelga <q>Password dimenticata?</q> nella schermata di accesso.",

  "device.subject": "Un nuovo telefono ha effettuato l'accesso a legaCrypt",
  "device.setup": "Il Suo account legaCrypt è stato appena configurato su un nuovo telefono: <b>{device}</b>.",
  "device.you": "Se è stato Lei, non deve fare nulla.",
  "device.notyou": "Se non è stato Lei, apra legaCrypt sul Suo telefono, vada in Impostazioni e lo rimuova. Poi cambi la password.",
  "device.button": "Apri Impostazioni",

  "password.subject": "La Sua password di legaCrypt è stata cambiata",
  "password.changed": "La Sua password di legaCrypt è stata appena cambiata. Gli altri telefoni collegati al Suo account dovranno accedere di nuovo.",
  "password.notyou": "Se non è stato Lei, ci contatti subito rispondendo a questa e-mail.",

  "recovery.subject": "Qualcuno sta recuperando il Suo account legaCrypt",
  "recovery.started": "Qualcuno ha iniziato a recuperare il Suo account legaCrypt con il Suo Recovery Kit. Se nessuno interviene, potrà scegliere una nuova password a partire da questa data: <b>{when}</b>.",
  "recovery.you": "<b>Se è Lei</b>, non deve fare nulla. Attenda fino ad allora.",
  "recovery.notyou": "<b>Se non è Lei</b>, usi il link qui sotto. Blocca subito il recupero e non cambia nient'altro.",
  "recovery.button": "Non sono io: blocca",

  "check.subject": "Non abbiamo notizie di {owner}",
  "check.witness": "{owner} usa legaCrypt per conservare documenti importanti per la famiglia e ha indicato Lei come testimone. Ogni tanto chiediamo conferma che vada tutto bene, e da molto tempo non riceviamo notizie.",
  "check.beneficiary": "{owner} usa legaCrypt per conservare documenti importanti per la famiglia e ha indicato Lei per riceverli. Ogni tanto chiediamo conferma che vada tutto bene, e da molto tempo non riceviamo notizie.",
  "check.please": "<b>Per favore, verifichi come sta.</b> Se va tutto bene, chieda di aprire legaCrypt.",
  "check.passed": "In caso di decesso di {owner}, cerchi l'e-mail che ha ricevuto con l'oggetto «{subject}» e tocchi il pulsante al suo interno.",
  "check.rule": "Nulla viene inviato a nessuno finché un testimone e un familiare non ci hanno entrambi avvisati. Dopo, {owner} ha 21 giorni per bloccare tutto.",

  "confirm.subject": "{confirmer} ci ha dato notizie di {owner}",
  "confirm.told": "{confirmer} ci ha comunicato il decesso di {owner}. Ci dispiace molto.",
  "confirm.true": "Se è vero, cerchi l'e-mail che ha ricevuto da {owner} con l'oggetto «{subject}» e tocchi il pulsante al suo interno.",
  "confirm.nottrue": "Se non è vero, non deve fare nulla.",

  "warning.dated.subject": "Le Sue note andranno alla Sua famiglia il {date}",
  "warning.dated.told": "{who} ci hanno comunicato il Suo decesso. <b>Le Sue note andranno alla Sua famiglia il {date}.</b>",
  "warning.dated.action": "Se sta leggendo questo messaggio, usi il link qui sotto. Blocca tutto subito e non viene inviato nulla.",
  "warning.first.subject": "{who} ci ha comunicato il Suo decesso",
  "warning.first.told": "{who} ci ha comunicato il Suo decesso. Non viene inviato nulla se nessun altro lo conferma, e in quel caso avrebbe 21 giorni per bloccare tutto.",
  "warning.first.action": "Se sta leggendo questo messaggio, usi il link qui sotto per bloccare tutto ora.",
  "warning.button": "Sono qui: blocca",

  "stopped.subject": "{owner} ci ha detto che va tutto bene",
  "stopped.told": "Lei ci aveva comunicato il decesso di {owner}. In seguito {owner} ci ha detto che va tutto bene, quindi non verrà inviato nulla.",
  "stopped.thanks": "Grazie per l'attenzione. Conservi l'e-mail che ha ricevuto.",

  "pdf.subject": "{owner} ha lasciato queste note per Lei",
  "pdf.subject.part": "{owner} ha lasciato queste note per Lei ({part} di {parts})",
  "pdf.intro": "Qualche tempo fa {owner} ha scritto informazioni di cui la famiglia potrebbe un giorno avere bisogno e ha chiesto a legaCrypt di consegnarle a Lei. Sono nel PDF allegato a questa e-mail.",
  "pdf.intro.part": "Qualche tempo fa {owner} ha scritto informazioni di cui la famiglia potrebbe un giorno avere bisogno e ha chiesto a legaCrypt di consegnarle a Lei. Sono nel PDF allegato a questa e-mail, che è la parte {part} di {parts}.",
  "pdf.locked": "Il PDF è bloccato. <b>Il codice per aprirlo non è in questa e-mail.</b> Glielo inviamo separatamente, subito dopo questa.",
  "pdf.private": "Noi non possiamo leggere queste note. Solo Lei può farlo, con il codice.",
  "pdf.filename": "{owner} - note per Lei",
  "pdf.filename.part": "{owner} - note per Lei {part} di {parts}",

  "handover.subject": "Il codice per aprire le note di {owner}",
  "handover.here": "Ecco il codice che apre il PDF con le note di {owner}, inviato nell'e-mail subito prima di questa:",
  "handover.how": "Quando il telefono o il computer chiede una password, digiti queste {count} lettere e cifre in maiuscolo, senza spazi.",
  "handover.keep": "Conservi questa e-mail in un luogo sicuro e non la inoltri insieme al PDF. Chi ha entrambi può leggere le note.",

  // Phone alerts. On a lock screen: never a name, never what is kept here.
  "push.release.title": "legaCrypt ha bisogno di Lei",
  "push.release.one": "Le Sue note andranno alla Sua famiglia tra 1 giorno, se non blocca tutto.",
  "push.release.many": "Le Sue note andranno alla Sua famiglia tra {days} giorni, se non blocca tutto.",
  "push.release.first": "Qualcuno ci ha comunicato il Suo decesso. Apra legaCrypt per bloccare tutto.",
  "push.recovery.title": "Qualcuno sta entrando nel Suo legaCrypt?",
  "push.recovery.body": "Qualcuno ha iniziato a usare il Suo Recovery Kit. Apra legaCrypt per bloccarlo, se non è Lei.",

  // Our emails to the Owner do not arrive (SCRUM-87).
  "check.unreachable.subject": "Non riusciamo a contattare {owner}",
  "check.unreachable.witness": "{owner} usa legaCrypt per conservare documenti importanti per la famiglia e ha indicato Lei come testimone. Ogni tanto chiediamo se va tutto bene, ma le nostre e-mail a {owner} non arrivano più. Quindi non sappiamo come sta, e forse non sa che lo stiamo chiedendo.",
  "check.unreachable.beneficiary": "{owner} usa legaCrypt per conservare documenti importanti per la famiglia e ha indicato Lei per riceverli. Ogni tanto chiediamo se va tutto bene, ma le nostre e-mail a {owner} non arrivano più. Quindi non sappiamo come sta, e forse non sa che lo stiamo chiedendo.",
  "push.ladder.body": "Le nostre e-mail non Le arrivano. Apra legaCrypt e ci dica che sta bene.",
};
