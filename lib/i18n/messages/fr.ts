import type { Messages } from "./en";

/** French. Formal address (vous). Not yet read by a native speaker: see ../languages.ts. */
export const fr: Messages = {
  "hello": "Bonjour {name},",
  "hello.nobody": "Bonjour,",
  "button.safe": "Je vais bien",

  "ladder.gentle.subject": "Un petit bonjour de legaCrypt",
  "ladder.gentle.opening": "Nous n'avons pas eu de vos nouvelles depuis un moment. Ceci est juste un petit bonjour.",
  "ladder.urgent.subject": "Merci de nous dire que vous allez bien",
  "ladder.urgent.opening": "Nous vous avons écrit plusieurs fois sans réponse, alors nous essayons de nouveau.",
  "ladder.critical.subject": "Nous n'avons toujours pas de vos nouvelles",
  "ladder.critical.opening": "Nous n'avons pas réussi à vous joindre, et nous ne voulons rien transmettre par erreur.",
  "ladder.action": "Il vous suffit d'ouvrir legaCrypt et d'appuyer sur <q>Je vais bien</q>. Cela prend un instant, puis nous vous laisserons tranquille.",
  "ladder.days.one": "Sans nouvelles de vous d'ici demain, nous demanderons aux personnes que vous avez choisies de prendre de vos nouvelles.",
  "ladder.days.many": "Sans nouvelles de vous dans les {days} prochains jours, nous demanderons aux personnes que vous avez choisies de prendre de vos nouvelles.",
  "ladder.days.none": "Nous demanderons bientôt aux personnes que vous avez choisies de prendre de vos nouvelles.",

  "concern.subject": "Merci de nous dire que vous allez bien",
  "concern.changed": "Quelque chose a changé sur le compte qui paie legaCrypt, et nous voulons être sûrs que vous allez bien.",
  "concern.action": "Il vous suffit d'ouvrir legaCrypt et d'appuyer sur <q>Je vais bien</q>. Ce que vous avez enregistré reste en sécurité, quoi qu'il arrive au paiement.",

  "code.signup.subject": "Votre code legaCrypt",
  "code.signup.why": "Voici le code pour confirmer votre adresse e-mail et terminer l'installation de legaCrypt.",
  "code.new-device.subject": "Votre code legaCrypt pour un nouveau téléphone",
  "code.new-device.why": "Quelqu'un se connecte à votre compte legaCrypt depuis un nouveau téléphone. Si c'est vous, voici le code.",
  "code.reset.subject": "Votre code legaCrypt pour changer votre mot de passe",
  "code.reset.why": "Voici le code pour choisir un nouveau mot de passe legaCrypt sur votre téléphone.",
  "code.recover.subject": "Votre code legaCrypt pour récupérer votre compte",
  "code.recover.why": "Voici le code pour commencer à récupérer votre compte legaCrypt avec votre Recovery Kit.",
  "code.confirm.subject": "Votre code legaCrypt",
  "code.confirm.why": "Voici le code pour terminer ce que vous avez commencé sur la page legaCrypt.",
  "code.billing.subject": "Votre code legaCrypt pour la page des formules",
  "code.billing.why": "Voici le code pour voir et modifier votre formule legaCrypt sur notre site.",
  "code.valid": "Le code est valable 10 minutes. Personne de legaCrypt ne vous le demandera jamais.",
  "code.ignore": "Si vous n'avez rien demandé, vous pouvez ignorer cet e-mail. Rien ne changera.",

  "registered.subject": "Vous avez déjà un compte legaCrypt",
  "registered.tried": "Quelqu'un a essayé de créer un nouveau compte legaCrypt avec cette adresse e-mail. Vous en avez déjà un, donc rien de nouveau n'a été créé.",
  "registered.signin": "Pour y accéder, ouvrez legaCrypt et connectez-vous. Si vous avez oublié votre mot de passe, choisissez <q>Mot de passe oublié ?</q> sur l'écran de connexion.",

  "device.subject": "Un nouveau téléphone s'est connecté à legaCrypt",
  "device.setup": "Votre compte legaCrypt vient d'être installé sur un nouveau téléphone : <b>{device}</b>.",
  "device.you": "Si c'était vous, vous n'avez rien à faire.",
  "device.notyou": "Si ce n'était pas vous, ouvrez legaCrypt sur votre propre téléphone, allez dans Réglages et supprimez-le. Changez ensuite votre mot de passe.",
  "device.button": "Ouvrir les Réglages",

  "password.subject": "Votre mot de passe legaCrypt a été changé",
  "password.changed": "Votre mot de passe legaCrypt vient d'être changé. Les autres téléphones connectés à votre compte devront se reconnecter.",
  "password.notyou": "Si ce n'était pas vous, contactez-nous tout de suite en répondant à cet e-mail.",

  "recovery.subject": "Quelqu'un récupère votre compte legaCrypt",
  "recovery.started": "Quelqu'un a commencé à récupérer votre compte legaCrypt avec votre Recovery Kit. Si personne n'arrête la récupération, cette personne pourra choisir un nouveau mot de passe à partir de cette date : <b>{when}</b>.",
  "recovery.you": "<b>Si c'est vous</b>, vous n'avez rien à faire. Attendez simplement cette date.",
  "recovery.notyou": "<b>Si ce n'est pas vous</b>, utilisez le lien ci-dessous. Il arrête la récupération immédiatement, et rien d'autre ne change.",
  "recovery.button": "Ce n'est pas moi : arrêter",

  "check.subject": "Nous n'avons pas de nouvelles de {owner}",
  "check.witness": "{owner} utilise legaCrypt pour garder des documents importants pour sa famille, et vous a désigné comme témoin. Nous lui demandons de temps en temps de nous dire que tout va bien, et nous n'avons pas de nouvelles depuis longtemps.",
  "check.beneficiary": "{owner} utilise legaCrypt pour garder des documents importants pour sa famille, et vous a désigné pour les recevoir. Nous lui demandons de temps en temps de nous dire que tout va bien, et nous n'avons pas de nouvelles depuis longtemps.",
  "check.please": "<b>Merci de prendre de ses nouvelles.</b> Si tout va bien, demandez-lui d'ouvrir legaCrypt.",
  "check.passed": "En cas de décès de {owner}, retrouvez l'e-mail que vous avez reçu de sa part, avec l'objet « {subject} », et appuyez sur le bouton qu'il contient.",
  "check.rule": "Rien n'est envoyé à personne tant qu'un témoin et un membre de la famille ne nous ont pas tous deux prévenus. {owner} a ensuite 21 jours pour tout arrêter.",

  "confirm.subject": "{confirmer} nous a contactés au sujet de {owner}",
  "confirm.told": "{confirmer} nous a annoncé le décès de {owner}. Nous sommes sincèrement désolés.",
  "confirm.true": "Si c'est exact, retrouvez l'e-mail que vous avez reçu de {owner}, avec l'objet « {subject} », et appuyez sur le bouton qu'il contient.",
  "confirm.nottrue": "Si ce n'est pas exact, vous n'avez rien à faire.",

  "warning.dated.subject": "Vos notes seront transmises à votre famille le {date}",
  "warning.dated.told": "{who} nous ont annoncé votre décès. <b>Vos notes seront transmises à votre famille le {date}.</b>",
  "warning.dated.action": "Si vous lisez ceci, utilisez le lien ci-dessous. Il arrête tout immédiatement, et rien n'est envoyé.",
  "warning.first.subject": "{who} nous a annoncé votre décès",
  "warning.first.told": "{who} nous a annoncé votre décès. Rien n'est envoyé si personne d'autre ne le confirme, et vous auriez alors 21 jours pour tout arrêter.",
  "warning.first.action": "Si vous lisez ceci, utilisez le lien ci-dessous pour tout arrêter maintenant.",
  "warning.button": "Je suis là : arrêter",

  "stopped.subject": "{owner} nous a dit que tout va bien",
  "stopped.told": "Vous nous aviez annoncé le décès de {owner}. Depuis, {owner} nous a dit que tout va bien, donc rien ne sera envoyé.",
  "stopped.thanks": "Merci de votre attention. Veuillez conserver l'e-mail que vous avez reçu.",

  "pdf.subject": "{owner} a laissé ces notes pour vous",
  "pdf.subject.part": "{owner} a laissé ces notes pour vous ({part} sur {parts})",
  "pdf.intro": "Il y a quelque temps, {owner} a noté des informations dont sa famille pourrait un jour avoir besoin, et a demandé à legaCrypt de vous les transmettre. Elles se trouvent dans le PDF joint à cet e-mail.",
  "pdf.intro.part": "Il y a quelque temps, {owner} a noté des informations dont sa famille pourrait un jour avoir besoin, et a demandé à legaCrypt de vous les transmettre. Elles se trouvent dans le PDF joint à cet e-mail, qui est la partie {part} sur {parts}.",
  "pdf.locked": "Le PDF est verrouillé. <b>Le code qui l'ouvre n'est pas dans cet e-mail.</b> Nous vous l'envoyons séparément, juste après celui-ci.",
  "pdf.private": "Nous ne pouvons pas lire ces notes. Vous seul le pouvez, avec le code.",
  "pdf.filename": "{owner} - notes pour vous",
  "pdf.filename.part": "{owner} - notes pour vous {part} sur {parts}",

  "handover.subject": "Le code pour ouvrir les notes de {owner}",
  "handover.here": "Voici le code qui ouvre le PDF des notes de {owner}, envoyé dans l'e-mail juste avant celui-ci :",
  "handover.how": "Quand votre téléphone ou votre ordinateur demande un mot de passe, saisissez ces {count} lettres et chiffres en majuscules, sans les espaces.",
  "handover.keep": "Gardez cet e-mail en lieu sûr, et ne le transférez pas avec le PDF. Toute personne qui a les deux peut lire les notes.",

  // Phone alerts. On a lock screen: never a name, never what is kept here.
  "push.release.title": "legaCrypt a besoin de vous",
  "push.release.one": "Vos notes seront transmises à votre famille dans 1 jour si vous n'arrêtez rien.",
  "push.release.many": "Vos notes seront transmises à votre famille dans {days} jours si vous n'arrêtez rien.",
  "push.release.first": "Quelqu'un nous a annoncé votre décès. Ouvrez legaCrypt pour tout arrêter.",
  "push.recovery.title": "Quelqu'un accède-t-il à votre legaCrypt ?",
  "push.recovery.body": "Quelqu'un a commencé à utiliser votre Recovery Kit. Ouvrez legaCrypt pour l'arrêter si ce n'est pas vous.",

  // Our emails to the Owner do not arrive (SCRUM-87).
  "check.unreachable.subject": "Nous n'arrivons pas à joindre {owner}",
  "check.unreachable.witness": "{owner} utilise legaCrypt pour garder des documents importants pour sa famille, et vous a désigné comme témoin. Nous lui demandons de temps en temps si tout va bien, mais nos e-mails ne lui parviennent plus. Nous ne savons donc pas comment se porte {owner}, qui ignore peut-être que nous posons la question.",
  "check.unreachable.beneficiary": "{owner} utilise legaCrypt pour garder des documents importants pour sa famille, et vous a désigné pour les recevoir. Nous lui demandons de temps en temps si tout va bien, mais nos e-mails ne lui parviennent plus. Nous ne savons donc pas comment se porte {owner}, qui ignore peut-être que nous posons la question.",
  "push.ladder.body": "Nos e-mails ne vous parviennent pas. Ouvrez legaCrypt et dites-nous que vous allez bien.",
};
