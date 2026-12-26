import type { Messages } from "./en";

/** Portuguese, as in Portugal. Formal address. Not yet read by a native speaker: see ../languages.ts. */
export const pt: Messages = {
  "hello": "Olá, {name},",
  "hello.nobody": "Olá,",
  "button.safe": "Estou bem",

  "ladder.gentle.subject": "Um olá da legaCrypt",
  "ladder.gentle.opening": "Há algum tempo que não temos notícias suas, por isso este é apenas um olá.",
  "ladder.urgent.subject": "Por favor, diga-nos que está bem",
  "ladder.urgent.opening": "Escrevemos-lhe algumas vezes e não tivemos resposta, por isso tentamos de novo.",
  "ladder.critical.subject": "Continuamos sem notícias suas",
  "ladder.critical.opening": "Não conseguimos contactar consigo e não queremos entregar nada por engano.",
  "ladder.action": "Basta abrir a legaCrypt e tocar em <q>Estou bem</q>. Demora um instante e depois deixamos de incomodar.",
  "ladder.days.one": "Se não tivermos notícias suas até amanhã, vamos pedir às pessoas que escolheu que vejam como está.",
  "ladder.days.many": "Se não tivermos notícias suas nos próximos {days} dias, vamos pedir às pessoas que escolheu que vejam como está.",
  "ladder.days.none": "Em breve vamos pedir às pessoas que escolheu que vejam como está.",

  "concern.subject": "Por favor, diga-nos que está bem",
  "concern.changed": "Algo mudou na conta com que a legaCrypt é paga, e queremos ter a certeza de que está bem.",
  "concern.action": "Basta abrir a legaCrypt e tocar em <q>Estou bem</q>. O que guardou continua seguro, aconteça o que acontecer com o pagamento.",

  "code.signup.subject": "O seu código legaCrypt",
  "code.signup.why": "Este é o código para confirmar o seu e-mail e terminar a configuração da legaCrypt.",
  "code.new-device.subject": "O seu código legaCrypt para um telemóvel novo",
  "code.new-device.why": "Alguém está a entrar na sua conta legaCrypt num telemóvel novo. Se for você, este é o código.",
  "code.reset.subject": "O seu código legaCrypt para mudar a palavra-passe",
  "code.reset.why": "Este é o código para escolher uma nova palavra-passe da legaCrypt no seu telemóvel.",
  "code.recover.subject": "O seu código legaCrypt para recuperar a conta",
  "code.recover.why": "Este é o código para começar a recuperar a sua conta legaCrypt com o seu Recovery Kit.",
  "code.confirm.subject": "O seu código legaCrypt",
  "code.confirm.why": "Este é o código para terminar o que começou na página da legaCrypt.",
  "code.billing.subject": "O seu código legaCrypt para a página de planos",
  "code.billing.why": "Este é o código para ver e alterar o seu plano da legaCrypt no nosso site.",
  "code.valid": "O código funciona durante 10 minutos. Ninguém da legaCrypt lho vai pedir.",
  "code.ignore": "Se não pediu isto, pode ignorar este e-mail. Nada vai mudar.",

  "registered.subject": "Já tem uma conta legaCrypt",
  "registered.tried": "Alguém tentou criar uma nova conta legaCrypt com este e-mail. Já tem uma, por isso nada de novo foi criado.",
  "registered.signin": "Para voltar a entrar, abra a legaCrypt e inicie sessão. Se se esqueceu da palavra-passe, escolha <q>Esqueceu-se da palavra-passe?</q> no ecrã de início de sessão.",

  "device.subject": "Um telemóvel novo entrou na legaCrypt",
  "device.setup": "A sua conta legaCrypt acabou de ser configurada num telemóvel novo: <b>{device}</b>.",
  "device.you": "Se foi você, não precisa de fazer nada.",
  "device.notyou": "Se não foi você, abra a legaCrypt no seu telemóvel, vá a Definições e remova-o. Depois, mude a sua palavra-passe.",
  "device.button": "Abrir Definições",

  "password.subject": "A sua palavra-passe da legaCrypt foi alterada",
  "password.changed": "A sua palavra-passe da legaCrypt acabou de ser alterada. Os outros telemóveis ligados à sua conta terão de iniciar sessão de novo.",
  "password.notyou": "Se não foi você, contacte-nos imediatamente respondendo a este e-mail.",

  "recovery.subject": "Alguém está a recuperar a sua conta legaCrypt",
  "recovery.started": "Alguém começou a recuperar a sua conta legaCrypt com o seu Recovery Kit. Se ninguém impedir, essa pessoa poderá escolher uma nova palavra-passe a partir desta data: <b>{when}</b>.",
  "recovery.you": "<b>Se for você</b>, não precisa de fazer nada. Aguarde até essa data.",
  "recovery.notyou": "<b>Se não for você</b>, use a ligação abaixo. Pára a recuperação de imediato e não muda mais nada.",
  "recovery.button": "Não sou eu: parar",

  "check.subject": "Não temos notícias de {owner}",
  "check.witness": "{owner} usa a legaCrypt para guardar documentos importantes para a família e escolheu-o como testemunha. De vez em quando pedimos que nos diga que está bem, e há muito tempo que não temos notícias.",
  "check.beneficiary": "{owner} usa a legaCrypt para guardar documentos importantes para a família e escolheu-o para os receber. De vez em quando pedimos que nos diga que está bem, e há muito tempo que não temos notícias.",
  "check.please": "<b>Por favor, veja como está.</b> Se estiver bem, peça-lhe que abra a legaCrypt.",
  "check.passed": "Se {owner} faleceu, procure o e-mail que lhe enviou com o assunto “{subject}” e toque no botão que lá está.",
  "check.rule": "Nada é enviado a ninguém até que uma testemunha e um familiar nos tenham ambos avisado. Depois disso, {owner} tem 21 dias para parar tudo.",

  "confirm.subject": "{confirmer} informou-nos sobre {owner}",
  "confirm.told": "{confirmer} informou-nos de que {owner} faleceu. Lamentamos muito.",
  "confirm.true": "Se for verdade, procure o e-mail que {owner} lhe enviou com o assunto “{subject}” e toque no botão que lá está.",
  "confirm.nottrue": "Se não for verdade, não precisa de fazer nada.",

  "warning.dated.subject": "As suas notas vão para a sua família em {date}",
  "warning.dated.told": "{who} informaram-nos do seu falecimento. <b>As suas notas vão para a sua família em {date}.</b>",
  "warning.dated.action": "Se está a ler isto, use a ligação abaixo. Pára tudo de imediato e nada é enviado.",
  "warning.first.subject": "{who} informou-nos do seu falecimento",
  "warning.first.told": "{who} informou-nos do seu falecimento. Nada é enviado se mais ninguém o confirmar, e nesse caso teria 21 dias para parar tudo.",
  "warning.first.action": "Se está a ler isto, use a ligação abaixo para parar agora.",
  "warning.button": "Estou aqui: parar",

  "stopped.subject": "{owner} disse-nos que está bem",
  "stopped.told": "Informou-nos de que {owner} tinha falecido. Entretanto, {owner} disse-nos que está bem, por isso nada será enviado.",
  "stopped.thanks": "Obrigado pela sua atenção. Por favor, guarde o e-mail que recebeu.",

  "pdf.subject": "{owner} deixou estas notas para si",
  "pdf.subject.part": "{owner} deixou estas notas para si ({part} de {parts})",
  "pdf.intro": "Há algum tempo, {owner} escreveu informações de que a família poderia um dia precisar e pediu à legaCrypt que lhas entregasse. Estão no PDF anexado a este e-mail.",
  "pdf.intro.part": "Há algum tempo, {owner} escreveu informações de que a família poderia um dia precisar e pediu à legaCrypt que lhas entregasse. Estão no PDF anexado a este e-mail, que é a parte {part} de {parts}.",
  "pdf.locked": "O PDF está bloqueado. <b>O código que o abre não está neste e-mail.</b> Enviamo-lo em separado, logo a seguir a este.",
  "pdf.private": "Nós não conseguimos ler estas notas. Só quem tem o código as pode ler.",
  "pdf.filename": "{owner} - notas para si",
  "pdf.filename.part": "{owner} - notas para si {part} de {parts}",

  "handover.subject": "O código para abrir as notas de {owner}",
  "handover.here": "Este é o código que abre o PDF com as notas de {owner}, que enviámos no e-mail imediatamente anterior a este:",
  "handover.how": "Quando o telemóvel ou computador pedir uma palavra-passe, escreva estas {count} letras e números em maiúsculas, sem os espaços.",
  "handover.keep": "Guarde este e-mail num lugar seguro e não o reencaminhe com o PDF. Quem tiver os dois pode ler as notas.",

  // Phone alerts. On a lock screen: never a name, never what is kept here.
  "push.release.title": "A legaCrypt precisa de si",
  "push.release.one": "As suas notas vão para a sua família dentro de 1 dia se não o impedir.",
  "push.release.many": "As suas notas vão para a sua família dentro de {days} dias se não o impedir.",
  "push.release.first": "Alguém nos informou do seu falecimento. Abra a legaCrypt para parar tudo.",
  "push.recovery.title": "Alguém está a entrar na sua legaCrypt?",
  "push.recovery.body": "Alguém começou a usar o seu Recovery Kit. Abra a legaCrypt para o impedir, se não for você.",

  // Our emails to the Owner do not arrive (SCRUM-87).
  "check.unreachable.subject": "Não conseguimos contactar {owner}",
  "check.unreachable.witness": "{owner} usa a legaCrypt para guardar documentos importantes para a família e escolheu-o como testemunha. De vez em quando perguntamos se está bem, mas os nossos e-mails já não lhe chegam. Por isso não sabemos como está, e talvez não saiba que estamos a perguntar.",
  "check.unreachable.beneficiary": "{owner} usa a legaCrypt para guardar documentos importantes para a família e escolheu-o para os receber. De vez em quando perguntamos se está bem, mas os nossos e-mails já não lhe chegam. Por isso não sabemos como está, e talvez não saiba que estamos a perguntar.",
  "push.ladder.body": "Os nossos e-mails não lhe estão a chegar. Abra a legaCrypt e diga-nos que está bem.",
};
