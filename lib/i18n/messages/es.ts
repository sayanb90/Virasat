import type { Messages } from "./en";

/** Spanish. Formal address (usted). Not yet read by a native speaker: see ../languages.ts. */
export const es: Messages = {
  "hello": "Hola, {name}:",
  "hello.nobody": "Hola:",
  "button.safe": "Estoy bien",

  "ladder.gentle.subject": "Un saludo de legaCrypt",
  "ladder.gentle.opening": "Hace tiempo que no sabemos de usted, así que esto es solo un saludo.",
  "ladder.urgent.subject": "Por favor, díganos que está bien",
  "ladder.urgent.opening": "Le hemos escrito varias veces y no hemos recibido respuesta, así que lo intentamos de nuevo.",
  "ladder.critical.subject": "Seguimos sin saber de usted",
  "ladder.critical.opening": "No hemos podido contactar con usted y no queremos entregar nada por error.",
  "ladder.action": "Solo tiene que abrir legaCrypt y tocar <q>Estoy bien</q>. Es un momento, y después no le molestaremos más.",
  "ladder.days.one": "Si no sabemos de usted en el próximo día, pediremos a las personas que usted eligió que comprueben cómo está.",
  "ladder.days.many": "Si no sabemos de usted en los próximos {days} días, pediremos a las personas que usted eligió que comprueben cómo está.",
  "ladder.days.none": "En breve pediremos a las personas que usted eligió que comprueben cómo está.",

  "concern.subject": "Por favor, díganos que está bien",
  "concern.changed": "Algo ha cambiado en la cuenta con la que se paga legaCrypt, y queremos asegurarnos de que usted está bien.",
  "concern.action": "Solo tiene que abrir legaCrypt y tocar <q>Estoy bien</q>. Lo que ha guardado sigue seguro, pase lo que pase con el pago.",

  "code.signup.subject": "Su código de legaCrypt",
  "code.signup.why": "Este es el código para confirmar su correo electrónico y terminar de configurar legaCrypt.",
  "code.new-device.subject": "Su código de legaCrypt para un teléfono nuevo",
  "code.new-device.why": "Alguien está entrando en su cuenta de legaCrypt desde un teléfono nuevo. Si es usted, este es el código.",
  "code.reset.subject": "Su código de legaCrypt para cambiar la contraseña",
  "code.reset.why": "Este es el código para elegir una nueva contraseña de legaCrypt en su teléfono.",
  "code.recover.subject": "Su código de legaCrypt para recuperar su cuenta",
  "code.recover.why": "Este es el código para empezar a recuperar su cuenta de legaCrypt con su Recovery Kit.",
  "code.confirm.subject": "Su código de legaCrypt",
  "code.confirm.why": "Este es el código para terminar lo que empezó en la página de legaCrypt.",
  "code.billing.subject": "Su código de legaCrypt para la página de planes",
  "code.billing.why": "Este es el código para ver y cambiar su plan de legaCrypt en nuestro sitio web.",
  "code.valid": "El código funciona durante 10 minutos. Nadie de legaCrypt se lo pedirá nunca.",
  "code.ignore": "Si usted no lo ha pedido, puede ignorar este correo. No cambiará nada.",

  "registered.subject": "Usted ya tiene una cuenta de legaCrypt",
  "registered.tried": "Alguien ha intentado crear una cuenta nueva de legaCrypt con este correo electrónico. Usted ya tiene una, así que no se ha creado nada nuevo.",
  "registered.signin": "Para volver a entrar, abra legaCrypt e inicie sesión. Si ha olvidado su contraseña, elija <q>¿Ha olvidado su contraseña?</q> en la pantalla de inicio de sesión.",

  "device.subject": "Un teléfono nuevo ha entrado en legaCrypt",
  "device.setup": "Su cuenta de legaCrypt se acaba de configurar en un teléfono nuevo: <b>{device}</b>.",
  "device.you": "Si ha sido usted, no tiene que hacer nada.",
  "device.notyou": "Si no ha sido usted, abra legaCrypt en su propio teléfono, vaya a Ajustes y elimínelo. Después, cambie su contraseña.",
  "device.button": "Abrir Ajustes",

  "password.subject": "Se ha cambiado su contraseña de legaCrypt",
  "password.changed": "Su contraseña de legaCrypt se acaba de cambiar. Los demás teléfonos conectados a su cuenta tendrán que volver a iniciar sesión.",
  "password.notyou": "Si no ha sido usted, póngase en contacto con nosotros de inmediato respondiendo a este correo.",

  "recovery.subject": "Alguien está recuperando su cuenta de legaCrypt",
  "recovery.started": "Alguien ha empezado a recuperar su cuenta de legaCrypt con su Recovery Kit. Si nadie lo detiene, podrá elegir una contraseña nueva a partir de esta fecha: <b>{when}</b>.",
  "recovery.you": "<b>Si es usted</b>, no tiene que hacer nada. Espere hasta entonces.",
  "recovery.notyou": "<b>Si no es usted</b>, use el enlace de abajo. Detiene la recuperación de inmediato y no cambia nada más.",
  "recovery.button": "No soy yo: detener",

  "check.subject": "No sabemos nada de {owner}",
  "check.witness": "{owner} usa legaCrypt para guardar documentos importantes para su familia y le nombró a usted como testigo. De vez en cuando le pedimos que nos diga que está bien, y hace mucho tiempo que no tenemos noticias.",
  "check.beneficiary": "{owner} usa legaCrypt para guardar documentos importantes para su familia y le nombró a usted para recibirlos. De vez en cuando le pedimos que nos diga que está bien, y hace mucho tiempo que no tenemos noticias.",
  "check.please": "<b>Por favor, compruebe cómo está.</b> Si está bien, pídale que abra legaCrypt.",
  "check.passed": "Si {owner} ha fallecido, busque el correo que le envió con el asunto «{subject}» y toque el botón que contiene.",
  "check.rule": "No se envía nada a nadie hasta que un testigo y un familiar nos lo hayan comunicado. Después, {owner} tiene 21 días para detenerlo.",

  "confirm.subject": "{confirmer} nos ha comunicado algo sobre {owner}",
  "confirm.told": "{confirmer} nos ha comunicado que {owner} ha fallecido. Lo sentimos mucho.",
  "confirm.true": "Si es cierto, busque el correo que {owner} le envió con el asunto «{subject}» y toque el botón que contiene.",
  "confirm.nottrue": "Si no es cierto, no tiene que hacer nada.",

  "warning.dated.subject": "Sus notas se entregarán a su familia el {date}",
  "warning.dated.told": "{who} nos han comunicado que usted ha fallecido. <b>Sus notas se entregarán a su familia el {date}.</b>",
  "warning.dated.action": "Si está leyendo esto, use el enlace de abajo. Lo detiene todo de inmediato y no se envía nada.",
  "warning.first.subject": "{who} nos ha comunicado que usted ha fallecido",
  "warning.first.told": "{who} nos ha comunicado que usted ha fallecido. No se envía nada si otra persona no lo confirma también, y entonces usted tendría 21 días para detenerlo.",
  "warning.first.action": "Si está leyendo esto, use el enlace de abajo para detenerlo ahora.",
  "warning.button": "Estoy aquí: detener",

  "stopped.subject": "{owner} nos ha dicho que está bien",
  "stopped.told": "Usted nos comunicó que {owner} había fallecido. Después, {owner} nos ha dicho que está bien, así que no se enviará nada.",
  "stopped.thanks": "Gracias por preocuparse. Por favor, conserve el correo que recibió.",

  "pdf.subject": "{owner} dejó estas notas para usted",
  "pdf.subject.part": "{owner} dejó estas notas para usted ({part} de {parts})",
  "pdf.intro": "Hace algún tiempo, {owner} anotó información que su familia podría necesitar algún día y pidió a legaCrypt que se la entregara a usted. Está en el PDF adjunto a este correo.",
  "pdf.intro.part": "Hace algún tiempo, {owner} anotó información que su familia podría necesitar algún día y pidió a legaCrypt que se la entregara a usted. Está en el PDF adjunto a este correo, que es la parte {part} de {parts}.",
  "pdf.locked": "El PDF está bloqueado. <b>El código que lo abre no está en este correo.</b> Se lo enviamos por separado, justo después de este.",
  "pdf.private": "Nosotros no podemos leer estas notas. Solo usted puede, con el código.",
  "pdf.filename": "{owner} - notas para usted",
  "pdf.filename.part": "{owner} - notas para usted {part} de {parts}",

  "handover.subject": "El código para abrir las notas de {owner}",
  "handover.here": "Este es el código que abre el PDF con las notas de {owner}, que le enviamos en el correo justo anterior a este:",
  "handover.how": "Cuando su teléfono u ordenador le pida una contraseña, escriba estas {count} letras y cifras en mayúsculas y sin espacios.",
  "handover.keep": "Guarde este correo en un lugar seguro y no lo reenvíe junto con el PDF. Quien tenga los dos puede leer las notas.",

  // Phone alerts. On a lock screen: never a name, never what is kept here.
  "push.release.title": "legaCrypt le necesita",
  "push.release.one": "Sus notas se entregarán a su familia en 1 día si no lo detiene.",
  "push.release.many": "Sus notas se entregarán a su familia en {days} días si no lo detiene.",
  "push.release.first": "Alguien nos ha comunicado que usted ha fallecido. Abra legaCrypt para detenerlo.",
  "push.recovery.title": "¿Alguien intenta entrar en su legaCrypt?",
  "push.recovery.body": "Alguien ha empezado a usar su Recovery Kit. Abra legaCrypt para detenerlo si no es usted.",

  // Our emails to the Owner do not arrive (SCRUM-87).
  "check.unreachable.subject": "No podemos contactar con {owner}",
  "check.unreachable.witness": "{owner} usa legaCrypt para guardar documentos importantes para su familia y le nombró a usted como testigo. De vez en cuando le preguntamos si está bien, pero nuestros correos ya no le llegan. Por eso no sabemos cómo está, y quizá no sepa que le estamos preguntando.",
  "check.unreachable.beneficiary": "{owner} usa legaCrypt para guardar documentos importantes para su familia y le nombró a usted para recibirlos. De vez en cuando le preguntamos si está bien, pero nuestros correos ya no le llegan. Por eso no sabemos cómo está, y quizá no sepa que le estamos preguntando.",
  "push.ladder.body": "Nuestros correos no le llegan. Abra legaCrypt y díganos que está bien.",
};
