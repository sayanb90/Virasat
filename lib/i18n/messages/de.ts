import type { Messages } from "./en";

/** German. Formal address (Sie). Not yet read by a native speaker: see ../languages.ts. */
export const de: Messages = {
  "hello": "Guten Tag {name},",
  "hello.nobody": "Guten Tag,",
  "button.safe": "Mir geht es gut",

  "ladder.gentle.subject": "Ein kurzer Gruß von legaCrypt",
  "ladder.gentle.opening": "Wir haben eine Weile nichts von Ihnen gehört. Dies ist nur ein freundlicher Gruß.",
  "ladder.urgent.subject": "Bitte sagen Sie uns, dass es Ihnen gut geht",
  "ladder.urgent.opening": "Wir haben Ihnen einige Male geschrieben und keine Antwort bekommen. Deshalb versuchen wir es noch einmal.",
  "ladder.critical.subject": "Wir haben noch immer nichts von Ihnen gehört",
  "ladder.critical.opening": "Wir konnten Sie nicht erreichen, und wir möchten nichts versehentlich weitergeben.",
  "ladder.action": "Öffnen Sie einfach legaCrypt und tippen Sie auf <q>Mir geht es gut</q>. Das dauert nur einen Moment, danach lassen wir Sie wieder in Ruhe.",
  "ladder.days.one": "Wenn wir bis morgen nichts von Ihnen hören, bitten wir die Menschen, die Sie ausgewählt haben, nach Ihnen zu sehen.",
  "ladder.days.many": "Wenn wir in den nächsten {days} Tagen nichts von Ihnen hören, bitten wir die Menschen, die Sie ausgewählt haben, nach Ihnen zu sehen.",
  "ladder.days.none": "Wir bitten nun bald die Menschen, die Sie ausgewählt haben, nach Ihnen zu sehen.",

  "concern.subject": "Bitte sagen Sie uns, dass es Ihnen gut geht",
  "concern.changed": "Bei dem Konto, von dem legaCrypt bezahlt wird, hat sich etwas geändert. Wir möchten sichergehen, dass es Ihnen gut geht.",
  "concern.action": "Öffnen Sie einfach legaCrypt und tippen Sie auf <q>Mir geht es gut</q>. Was Sie gespeichert haben, bleibt sicher, ganz gleich, was mit der Zahlung geschieht.",

  "code.signup.subject": "Ihr legaCrypt-Code",
  "code.signup.why": "Mit diesem Code bestätigen Sie Ihre E-Mail-Adresse und schließen die Einrichtung von legaCrypt ab.",
  "code.new-device.subject": "Ihr legaCrypt-Code für ein neues Telefon",
  "code.new-device.why": "Jemand meldet sich auf einem neuen Telefon bei Ihrem legaCrypt-Konto an. Wenn Sie das sind, finden Sie hier den Code.",
  "code.reset.subject": "Ihr legaCrypt-Code zum Ändern des Passworts",
  "code.reset.why": "Mit diesem Code wählen Sie auf Ihrem Telefon ein neues legaCrypt-Passwort.",
  "code.recover.subject": "Ihr legaCrypt-Code zur Wiederherstellung Ihres Kontos",
  "code.recover.why": "Mit diesem Code beginnen Sie, Ihr legaCrypt-Konto mit Ihrem Recovery Kit wiederherzustellen.",
  "code.confirm.subject": "Ihr legaCrypt-Code",
  "code.confirm.why": "Mit diesem Code schließen Sie ab, was Sie auf der legaCrypt-Seite begonnen haben.",
  "code.billing.subject": "Ihr legaCrypt-Code für die Tarifseite",
  "code.billing.why": "Mit diesem Code können Sie Ihren legaCrypt-Tarif auf unserer Website ansehen und ändern.",
  "code.valid": "Der Code gilt 10 Minuten. Niemand von legaCrypt wird Sie jemals danach fragen.",
  "code.ignore": "Wenn Sie das nicht angefordert haben, können Sie diese E-Mail ignorieren. Es ändert sich nichts.",

  "registered.subject": "Sie haben bereits ein legaCrypt-Konto",
  "registered.tried": "Jemand wollte mit dieser E-Mail-Adresse ein neues legaCrypt-Konto anlegen. Sie haben bereits eines, deshalb wurde nichts Neues angelegt.",
  "registered.signin": "Um wieder hineinzukommen, öffnen Sie legaCrypt und melden Sie sich an. Wenn Sie Ihr Passwort vergessen haben, wählen Sie bei der Anmeldung <q>Passwort vergessen?</q>.",

  "device.subject": "Ein neues Telefon hat sich bei legaCrypt angemeldet",
  "device.setup": "Ihr legaCrypt-Konto wurde gerade auf einem neuen Telefon eingerichtet: <b>{device}</b>.",
  "device.you": "Wenn Sie das waren, müssen Sie nichts tun.",
  "device.notyou": "Wenn Sie das nicht waren, öffnen Sie legaCrypt auf Ihrem eigenen Telefon, gehen Sie zu den Einstellungen und entfernen Sie es. Ändern Sie danach Ihr Passwort.",
  "device.button": "Einstellungen öffnen",

  "password.subject": "Ihr legaCrypt-Passwort wurde geändert",
  "password.changed": "Ihr legaCrypt-Passwort wurde gerade geändert. Alle anderen Telefone, die bei Ihrem Konto angemeldet sind, müssen sich neu anmelden.",
  "password.notyou": "Wenn Sie das nicht waren, melden Sie sich bitte sofort bei uns, indem Sie auf diese E-Mail antworten.",

  "recovery.subject": "Jemand stellt Ihr legaCrypt-Konto wieder her",
  "recovery.started": "Jemand hat begonnen, Ihr legaCrypt-Konto mit Ihrem Recovery Kit wiederherzustellen. Wenn niemand das stoppt, kann diese Person ab <b>{when}</b> ein neues Passwort wählen.",
  "recovery.you": "<b>Wenn Sie das sind</b>, müssen Sie nichts tun. Bitte warten Sie bis dahin.",
  "recovery.notyou": "<b>Wenn Sie das nicht sind</b>, nutzen Sie den Link unten. Er stoppt die Wiederherstellung sofort, sonst ändert sich nichts.",
  "recovery.button": "Das bin ich nicht – stoppen",

  "check.subject": "Wir haben nichts von {owner} gehört",
  "check.witness": "{owner} bewahrt mit legaCrypt wichtige Unterlagen für die Familie auf und hat Sie als Zeugen benannt. Wir fragen von Zeit zu Zeit nach, ob alles in Ordnung ist, und haben schon lange nichts mehr gehört.",
  "check.beneficiary": "{owner} bewahrt mit legaCrypt wichtige Unterlagen für die Familie auf und hat Sie als Empfänger benannt. Wir fragen von Zeit zu Zeit nach, ob alles in Ordnung ist, und haben schon lange nichts mehr gehört.",
  "check.please": "<b>Bitte sehen Sie nach dem Rechten.</b> Wenn alles in Ordnung ist, bitten Sie darum, legaCrypt zu öffnen.",
  "check.passed": "Wenn {owner} verstorben ist, suchen Sie bitte die E-Mail, die Sie von {owner} erhalten haben, mit dem Betreff „{subject}“, und tippen Sie auf die Schaltfläche darin.",
  "check.rule": "Niemand erhält etwas, bevor sowohl ein Zeuge als auch ein Familienmitglied uns Bescheid gegeben haben. Danach hat {owner} noch 21 Tage Zeit, alles zu stoppen.",

  "confirm.subject": "{confirmer} hat uns etwas über {owner} mitgeteilt",
  "confirm.told": "{confirmer} hat uns mitgeteilt, dass {owner} verstorben ist. Es tut uns sehr leid.",
  "confirm.true": "Wenn das stimmt, suchen Sie bitte die E-Mail, die Sie von {owner} erhalten haben, mit dem Betreff „{subject}“, und tippen Sie auf die Schaltfläche darin.",
  "confirm.nottrue": "Wenn das nicht stimmt, müssen Sie nichts tun.",

  "warning.dated.subject": "Ihre Notizen gehen am {date} an Ihre Familie",
  "warning.dated.told": "{who} haben uns mitgeteilt, dass Sie verstorben sind. <b>Ihre Notizen gehen am {date} an Ihre Familie.</b>",
  "warning.dated.action": "Wenn Sie dies lesen, nutzen Sie den Link unten. Er stoppt sofort alles, und es wird nichts verschickt.",
  "warning.first.subject": "{who} hat uns mitgeteilt, dass Sie verstorben sind",
  "warning.first.told": "{who} hat uns mitgeteilt, dass Sie verstorben sind. Es wird nichts verschickt, solange nicht noch jemand das bestätigt, und danach hätten Sie 21 Tage Zeit, es zu stoppen.",
  "warning.first.action": "Wenn Sie dies lesen, nutzen Sie den Link unten, um es jetzt zu stoppen.",
  "warning.button": "Ich bin da – stoppen",

  "stopped.subject": "{owner} hat uns mitgeteilt, dass alles in Ordnung ist",
  "stopped.told": "Sie hatten uns mitgeteilt, dass {owner} verstorben ist. Inzwischen hat sich {owner} bei uns gemeldet. Es ist alles in Ordnung, und es wird nichts verschickt.",
  "stopped.thanks": "Danke, dass Sie sich gekümmert haben. Bitte bewahren Sie die E-Mail auf, die Sie erhalten haben.",

  "pdf.subject": "{owner} hat diese Notizen für Sie hinterlassen",
  "pdf.subject.part": "{owner} hat diese Notizen für Sie hinterlassen ({part} von {parts})",
  "pdf.intro": "Vor einiger Zeit hat {owner} Angaben aufgeschrieben, die die Familie eines Tages brauchen könnte, und legaCrypt gebeten, sie an Sie weiterzugeben. Sie finden sie in der PDF-Datei im Anhang dieser E-Mail.",
  "pdf.intro.part": "Vor einiger Zeit hat {owner} Angaben aufgeschrieben, die die Familie eines Tages brauchen könnte, und legaCrypt gebeten, sie an Sie weiterzugeben. Sie finden sie in der PDF-Datei im Anhang dieser E-Mail. Dies ist Teil {part} von {parts}.",
  "pdf.locked": "Die PDF-Datei ist gesperrt. <b>Der Code zum Öffnen steht nicht in dieser E-Mail.</b> Wir schicken ihn Ihnen getrennt, direkt nach dieser E-Mail.",
  "pdf.private": "Wir selbst können diese Notizen nicht lesen. Nur Sie können das, mit dem Code.",
  "pdf.filename": "{owner} - Notizen für Sie",
  "pdf.filename.part": "{owner} - Notizen für Sie {part} von {parts}",

  "handover.subject": "Der Code zum Öffnen der Notizen von {owner}",
  "handover.here": "Hier ist der Code, der die PDF-Datei mit den Notizen von {owner} öffnet. Wir haben sie Ihnen in der E-Mail direkt vor dieser geschickt:",
  "handover.how": "Wenn Ihr Telefon oder Computer nach einem Passwort fragt, geben Sie diese {count} Buchstaben und Ziffern in Großbuchstaben und ohne Leerzeichen ein.",
  "handover.keep": "Bitte bewahren Sie diese E-Mail sicher auf und leiten Sie sie nicht zusammen mit der PDF-Datei weiter. Wer beides hat, kann die Notizen lesen.",

  // Phone alerts. On a lock screen: never a name, never what is kept here.
  "push.release.title": "legaCrypt braucht Sie",
  "push.release.one": "Ihre Notizen gehen in 1 Tag an Ihre Familie, wenn Sie es nicht stoppen.",
  "push.release.many": "Ihre Notizen gehen in {days} Tagen an Ihre Familie, wenn Sie es nicht stoppen.",
  "push.release.first": "Jemand hat uns mitgeteilt, dass Sie verstorben sind. Öffnen Sie legaCrypt, um es zu stoppen.",
  "push.recovery.title": "Verschafft sich jemand Zugang zu Ihrem legaCrypt?",
  "push.recovery.body": "Jemand hat begonnen, Ihr Recovery Kit zu benutzen. Öffnen Sie legaCrypt, um es zu stoppen, wenn Sie das nicht sind.",

  // Our emails to the Owner do not arrive (SCRUM-87).
  "check.unreachable.subject": "Wir können {owner} nicht erreichen",
  "check.unreachable.witness": "{owner} bewahrt mit legaCrypt wichtige Unterlagen für die Familie auf und hat Sie als Zeugen benannt. Wir fragen von Zeit zu Zeit nach, ob alles in Ordnung ist, aber unsere E-Mails an {owner} kommen nicht mehr an. Wir wissen also nicht, wie es {owner} geht, und unsere Fragen sind vielleicht gar nicht bekannt.",
  "check.unreachable.beneficiary": "{owner} bewahrt mit legaCrypt wichtige Unterlagen für die Familie auf und hat Sie als Empfänger benannt. Wir fragen von Zeit zu Zeit nach, ob alles in Ordnung ist, aber unsere E-Mails an {owner} kommen nicht mehr an. Wir wissen also nicht, wie es {owner} geht, und unsere Fragen sind vielleicht gar nicht bekannt.",
  "push.ladder.body": "Unsere E-Mails an Sie kommen nicht an. Bitte öffnen Sie legaCrypt und sagen Sie uns, dass es Ihnen gut geht.",
};
