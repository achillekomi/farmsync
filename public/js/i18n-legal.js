// Texts of the legal pages (views/legal.js): legal notice, privacy, terms of use.
// Written 09/12/2026 in plain words for farm teams; not reviewed by a lawyer yet.
// Who publishes the app (name, address, contact…) is not written here: an admin sets
// it in the app (Compte > À propos), it fills {publisher} and {contact}.
// A body is paragraphs separated by a blank line; a line starting with "- " is a bullet.

export const fr = {
  'legal.about': 'À propos',
  'profile.title': 'Mon profil',
  'profile.edit': 'Modifier mon profil',
  'profile.choosePhoto': 'Prendre ou choisir une photo',
  'profile.removePhoto': 'Retirer la photo',
  'profile.photoHint': 'Votre photo est vue par les personnes de vos fermes.',
  'profile.name': 'Votre nom',
  'profile.contactHint': 'Pour changer votre téléphone ou votre e-mail, demandez au propriétaire de la ferme : ils servent à vous connecter.',
  'profile.saved': 'Profil enregistré',
  'err.bad_photo': 'Cette photo n’a pas pu être utilisée. Essayez-en une autre.',
  'passkey.title': 'Connexion par empreinte',
  'passkey.onHere': 'Activée sur ce téléphone',
  'passkey.offHere': 'Au choix : entrer sans taper son code',
  'passkey.explain': 'Ouvrez l’application avec votre empreinte (ou votre visage, ou le code de verrouillage du téléphone), même sans réseau. Votre code PIN ou mot de passe marche toujours.',
  'passkey.shared': 'Sur un téléphone partagé, toute empreinte enregistrée dans le téléphone ouvrira votre compte. N’activez pas l’empreinte si d’autres personnes y ont mis la leur.',
  'passkey.private': 'Votre empreinte ne quitte jamais le téléphone : l’application ne la reçoit pas.',
  'passkey.turnOn': 'Activer sur ce téléphone',
  'passkey.turnOff': 'Désactiver sur ce téléphone',
  'passkey.turnedOn': 'Empreinte activée',
  'passkey.turnedOff': 'Empreinte désactivée',
  'passkey.label': 'Téléphone, ajouté le {date}',
  'passkey.signIn': 'Entrer avec l’empreinte',
  'passkey.orCode': 'ou avec votre code',
  'err.passkey_failed': 'Empreinte non reconnue. Réessayez ou entrez votre code.',
  'err.passkey_expired': 'Trop lent. Réessayez.',
  'err.passkey_revoked': 'L’empreinte ne marche plus sur ce compte (code changé par le propriétaire). Entrez votre code, puis réactivez-la dans Compte.',
  'err.passkey_unsupported': 'Ce téléphone ne permet pas la connexion par empreinte.',
  'err.passkey_too_many': 'Trop d’empreintes sur ce compte. Désactivez-en une sur un ancien téléphone.',
  'err.passkey_cancelled': 'Empreinte non enregistrée ou annulée. Réessayez.',
  'err.passkey_exists': 'L’empreinte est déjà activée sur ce téléphone.',
  'err.passkey_none': 'Aucune empreinte activée sur ce téléphone.',
  'support.title': 'Contacter le service client',
  'support.hint': 'Appel ou e-mail, en cas de difficulté',
  'support.needHelp': 'Besoin d’aide ?',
  'support.lead': 'Un problème avec l’application ? Le service client de {publisher} vous aide.',
  'support.call': 'Appeler',
  'support.mail': 'Envoyer un e-mail',
  'support.mailSubject': 'Aide avec l’application de la ferme',
  'support.none': 'Le contact du service client n’est pas encore renseigné. Demandez au propriétaire de votre ferme.',
  'support.farmFirst': 'Pour un code oublié ou un accès à une ferme, demandez d’abord au propriétaire de votre ferme : c’est lui qui gère les comptes.',
  'legal.notice': 'Mentions légales',
  'legal.privacy': 'Confidentialité',
  'legal.terms': 'Conditions d’utilisation',
  'legal.termsShort': 'Conditions',
  'legal.noticeHint': 'Qui édite et héberge l’application',
  'legal.privacyHint': 'Les données enregistrées, qui les voit, combien de temps',
  'legal.termsHint': 'Les règles pour les fermes et leurs équipes',
  'legal.updated': 'Mise à jour : {date}',
  'legal.missing': 'à compléter',
  'legal.ownerContact': 'le propriétaire de votre ferme',
  'legal.notAdvice': 'Les admins voient seuls ce message : ces textes sont un modèle de départ, à faire relire par un juriste avant un usage payant ou à grande échelle.',
  'legal.edit': 'Éditeur et contact',
  'legal.editHint': 'Affichés dans les mentions légales et la confidentialité, pour toutes les fermes',
  'legal.saved': 'Enregistré',
  'legal.f.publisher_name': 'Éditeur',
  'legal.f.publisher_address': 'Siège',
  'legal.f.rccm': 'RCCM',
  'legal.f.nif': 'NIF',
  'legal.f.capital': 'Capital social',
  'legal.f.director': 'Directeur de la publication',
  'legal.f.contact_email': 'E-mail de contact',
  'legal.f.contact_phone': 'Téléphone de contact',
  'legal.hint.publisher_address': 'Par exemple : quartier, ville, pays',
  'legal.hint.capital': 'Par exemple : 1 000 000 F CFA',

  'legal.notice.host.title': 'Hébergement',
  'legal.notice.host.body':
    'L’application et ses données sont hébergées par Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, États-Unis (cloudflare.com). La base de données et les photos sont gardées dans des centres de données en Europe de l’Ouest.',
  'legal.notice.ip.title': 'Propriété',
  'legal.notice.ip.body':
    'L’application, ses écrans et ses textes appartiennent à {publisher}. Les données saisies par une ferme appartiennent à cette ferme (voir les conditions d’utilisation).',
  'legal.notice.contact.title': 'Contact',
  'legal.notice.contact.body': 'Pour toute question sur l’application ou sur ces pages : {contact}.',

  'legal.privacy.who.title': 'Qui est responsable',
  'legal.privacy.who.body':
    'Chaque ferme décide de ce qu’elle enregistre sur ses employés, ses clients et ses fournisseurs : le propriétaire de la ferme est responsable de ces données.\n\n{publisher} fournit et héberge l’application pour les fermes. Il ne traite leurs données que pour faire marcher l’application, et il est responsable des comptes (nom, téléphone, e-mail, code).',
  'legal.privacy.what.title': 'Les données enregistrées',
  'legal.privacy.what.body':
    '- Comptes : nom, téléphone ou e-mail, rôle sur chaque ferme, langue. Le code PIN et le mot de passe ne sont jamais gardés en clair, seulement une empreinte chiffrée.\n- Personnel et journaliers : nom, téléphone, salaire ou prix de la journée, présences, paiements, tâches.\n- Clients et fournisseurs : nom, téléphone, ventes, crédits et dettes.\n- Photos (reçus, flacons, sacs, travaux, animaux) avec leur heure et, si le téléphone le permet, la position GPS où elles ont été prises.\n- La position GPS de la ferme, pour la météo.\n- Le travail de la ferme : animaux, cultures, stock, argent, historique des corrections.\n- Pour la sécurité : l’adresse IP et l’heure des connexions, et les essais de connexion ratés.',
  'legal.privacy.why.title': 'À quoi elles servent',
  'legal.privacy.why.body':
    '- Faire marcher la gestion de la ferme, même sans réseau.\n- Prouver le travail et les dépenses : les photos et leur position GPS sont vérifiées par le propriétaire avant de payer.\n- Envoyer le rapport du dimanche et les comptes du mois aux adresses choisies par le propriétaire.\n- Protéger les comptes contre les intrus.\n\nPas de publicité, pas de vente de données, pas de décision automatique sur les personnes.',
  'legal.privacy.see.title': 'Qui les voit',
  'legal.privacy.see.body':
    '- Le propriétaire voit tout ce qui concerne sa ferme.\n- Le gérant voit ce qu’il faut pour le travail du jour ; il ne voit pas le tableau de bord, la banque ni la tontine.\n- Le lecteur lit sans rien changer.\n- Les admins de {publisher} peuvent y accéder pour l’assistance et la maintenance.\n\nUne ferme ne voit jamais les données d’une autre ferme. Le serveur vérifie ces règles à chaque demande.',
  'legal.privacy.where.title': 'Où elles sont gardées',
  'legal.privacy.where.body':
    'Sur le téléphone de chaque personne (pour travailler sans réseau) et chez Cloudflare, en Europe de l’Ouest. Les données quittent donc le Togo ou le Cameroun.\n\nPrestataires :\n- Cloudflare : hébergement, envoi des e-mails, lecture du poids sur la photo de la balance par intelligence artificielle (Cloudflare ne s’en sert pas pour entraîner ses modèles).\n- Open-Meteo : reçoit seulement la position de la ferme pour la météo, sans nom ni autre donnée.',
  'legal.privacy.keep.title': 'Combien de temps',
  'legal.privacy.keep.body':
    '- Tant que la ferme utilise l’application. Un élément supprimé reste marqué « supprimé » dans l’historique des corrections.\n- Les sauvegardes de chaque semaine sont gardées un an.\n- Les photos téléchargées sur un téléphone s’effacent avec « Vider les fichiers téléchargés » dans Compte.\n- Quand une ferme arrête, elle peut recevoir une copie de ses données ; elles sont ensuite effacées, et disparaissent des sauvegardes au plus tard un an après.',
  'legal.privacy.safe.title': 'Sécurité',
  'legal.privacy.safe.body':
    'Connexion toujours chiffrée (https), codes gardés chiffrés, compte bloqué après plusieurs essais ratés, accès selon le rôle vérifié par le serveur. Protégez aussi votre téléphone par un code de verrouillage et ne donnez votre code à personne.\n\nConnexion par empreinte (au choix) : l’empreinte reste dans le téléphone et l’application ne la reçoit jamais. Le serveur garde seulement une clé qui vérifie que le téléphone a reconnu la personne. Sur un téléphone partagé, toute empreinte enregistrée dans le téléphone peut ouvrir le compte.',
  'legal.privacy.rights.title': 'Vos droits',
  'legal.privacy.rights.body':
    'Au Togo (loi n° 2019-014 du 29 octobre 2019) comme au Cameroun (loi n° 2024/017 du 23 décembre 2024), chaque personne peut savoir quelles données la concernent, les faire corriger, s’opposer à leur usage et demander leur suppression, sauf ce que la ferme doit garder pour ses comptes.\n\nPour cela, demandez au propriétaire de votre ferme, ou écrivez à {contact}. La réponse vient au plus tard dans un mois.\n\nEn cas de désaccord, vous pouvez vous plaindre à l’IPDCP (Instance de protection des données à caractère personnel) au Togo, ou à l’autorité de protection des données personnelles au Cameroun.',

  'legal.terms.what.title': 'L’application',
  'legal.terms.what.body':
    '{publisher} met l’application à la disposition des fermes pour gérer l’élevage, les cultures, le stock, l’argent et le personnel. Elle est gratuite pour l’instant. Si cela change, chaque ferme sera prévenue à l’avance et restera libre d’arrêter.',
  'legal.terms.accounts.title': 'Les comptes',
  'legal.terms.accounts.body':
    '- Chaque personne a son propre compte. Ne prêtez pas votre code.\n- Le propriétaire crée les comptes de son équipe et coupe l’accès de ceux qui partent.\n- Ce qui est fait avec un compte est enregistré à son nom.',
  'legal.terms.data.title': 'Les données de la ferme',
  'legal.terms.data.body':
    'Chaque ferme reste propriétaire de ses données. {publisher} ne s’en sert que pour faire marcher l’application et aider la ferme. Il ne les vend pas et ne les montre à aucune autre ferme. La ferme peut demander une copie de ses données à tout moment.',
  'legal.terms.owner.title': 'Ce que le propriétaire s’engage à faire',
  'legal.terms.owner.body':
    '- Dire à ses employés, journaliers, clients et fournisseurs que leur nom, leur téléphone et ce qui les concerne sont enregistrés, et pourquoi.\n- Prévenir son équipe que certaines photos sont obligatoires et gardent l’heure et la position GPS, pour prouver le travail.\n- N’enregistrer que ce qui est utile à la ferme, et ne pas se servir des photos et des positions pour autre chose que le travail.\n- Répondre aux demandes des personnes sur leurs données.',
  'legal.terms.use.title': 'Bon usage',
  'legal.terms.use.body':
    'Saisissez des informations exactes. N’essayez pas de voir les données d’une autre ferme ni de contourner les protections de l’application.',
  'legal.terms.limits.title': 'Limites',
  'legal.terms.limits.body':
    'L’application marche sans réseau et les données sont sauvegardées chaque semaine, mais {publisher} ne peut pas garantir qu’elle sera toujours disponible ni sans erreur. Les alertes et conseils (météo, rations, prix, moment de vendre) sont des aides : le propriétaire reste responsable de ses décisions.',
  'legal.terms.end.title': 'Arrêter',
  'legal.terms.end.body':
    'Une ferme peut arrêter à tout moment, recevoir une copie de ses données, puis demander leur effacement. {publisher} peut couper un compte qui abuse de l’application. Ces conditions peuvent changer : la date de mise à jour est indiquée en haut de la page.',
};

export const en = {
  'legal.about': 'About',
  'profile.title': 'My profile',
  'profile.edit': 'Edit my profile',
  'profile.choosePhoto': 'Take or choose a photo',
  'profile.removePhoto': 'Remove the photo',
  'profile.photoHint': 'The people of your farms see your photo.',
  'profile.name': 'Your name',
  'profile.contactHint': 'To change your phone or e-mail, ask the farm’s owner: they are how you sign in.',
  'profile.saved': 'Profile saved',
  'err.bad_photo': 'This photo could not be used. Try another one.',
  'passkey.title': 'Fingerprint sign-in',
  'passkey.onHere': 'On for this phone',
  'passkey.offHere': 'Optional: get in without typing your code',
  'passkey.explain': 'Open the app with your fingerprint (or your face, or the phone’s screen lock), even without a network. Your PIN or password still works.',
  'passkey.shared': 'On a shared phone, any fingerprint saved in the phone will open your account. Don’t turn this on if other people have saved theirs.',
  'passkey.private': 'Your fingerprint never leaves the phone: the app never receives it.',
  'passkey.turnOn': 'Turn on for this phone',
  'passkey.turnOff': 'Turn off for this phone',
  'passkey.turnedOn': 'Fingerprint turned on',
  'passkey.turnedOff': 'Fingerprint turned off',
  'passkey.label': 'Phone, added on {date}',
  'passkey.signIn': 'Sign in with fingerprint',
  'passkey.orCode': 'or with your code',
  'err.passkey_failed': 'Fingerprint not recognised. Try again or enter your code.',
  'err.passkey_expired': 'Too slow. Try again.',
  'err.passkey_revoked': 'The fingerprint no longer works for this account (code changed by the owner). Enter your code, then turn it on again in Account.',
  'err.passkey_unsupported': 'This phone can’t sign in with a fingerprint.',
  'err.passkey_too_many': 'Too many fingerprints on this account. Turn one off on an old phone.',
  'err.passkey_cancelled': 'Fingerprint not saved or cancelled. Try again.',
  'err.passkey_exists': 'The fingerprint is already on for this phone.',
  'err.passkey_none': 'No fingerprint turned on for this phone.',
  'support.title': 'Contact customer support',
  'support.hint': 'Call or e-mail, if you have a problem',
  'support.needHelp': 'Need help?',
  'support.lead': 'A problem with the app? {publisher} customer support will help you.',
  'support.call': 'Call',
  'support.mail': 'Send an e-mail',
  'support.mailSubject': 'Help with the farm app',
  'support.none': 'The customer support contact is not set yet. Ask your farm’s owner.',
  'support.farmFirst': 'For a forgotten code or access to a farm, first ask your farm’s owner: they manage the accounts.',
  'legal.notice': 'Legal notice',
  'legal.privacy': 'Privacy',
  'legal.terms': 'Terms of use',
  'legal.termsShort': 'Terms',
  'legal.noticeHint': 'Who publishes and hosts the app',
  'legal.privacyHint': 'The data kept, who sees it, for how long',
  'legal.termsHint': 'The rules for farms and their teams',
  'legal.updated': 'Updated: {date}',
  'legal.missing': 'to be completed',
  'legal.ownerContact': 'your farm’s owner',
  'legal.notAdvice': 'Only admins see this: these texts are a starting model, to be reviewed by a lawyer before paid or large-scale use.',
  'legal.edit': 'Publisher and contact',
  'legal.editHint': 'Shown in the legal notice and privacy pages, for every farm',
  'legal.saved': 'Saved',
  'legal.f.publisher_name': 'Publisher',
  'legal.f.publisher_address': 'Registered office',
  'legal.f.rccm': 'Trade register (RCCM)',
  'legal.f.nif': 'Tax number (NIF)',
  'legal.f.capital': 'Share capital',
  'legal.f.director': 'Publication director',
  'legal.f.contact_email': 'Contact e-mail',
  'legal.f.contact_phone': 'Contact phone',
  'legal.hint.publisher_address': 'For example: area, town, country',
  'legal.hint.capital': 'For example: 1,000,000 CFA francs',

  'legal.notice.host.title': 'Hosting',
  'legal.notice.host.body':
    'The app and its data are hosted by Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, United States (cloudflare.com). The database and the photos are kept in data centres in Western Europe.',
  'legal.notice.ip.title': 'Ownership',
  'legal.notice.ip.body': 'The app, its screens and its texts belong to {publisher}. The data a farm enters belongs to that farm (see the terms of use).',
  'legal.notice.contact.title': 'Contact',
  'legal.notice.contact.body': 'For any question about the app or these pages: {contact}.',

  'legal.privacy.who.title': 'Who is responsible',
  'legal.privacy.who.body':
    'Each farm decides what it records about its staff, customers and suppliers: the farm’s owner is responsible for that data.\n\n{publisher} provides and hosts the app for the farms. It handles their data only to run the app, and it is responsible for the accounts (name, phone, e-mail, code).',
  'legal.privacy.what.title': 'The data kept',
  'legal.privacy.what.body':
    '- Accounts: name, phone or e-mail, role on each farm, language. PINs and passwords are never kept in the clear, only an encrypted fingerprint.\n- Staff and day labourers: name, phone, salary or daily rate, attendance, payments, tasks.\n- Customers and suppliers: name, phone, sales, credit and debts.\n- Photos (receipts, bottles, bags, work, animals) with their time and, when the phone allows it, the GPS position where they were taken.\n- The farm’s GPS position, for the weather.\n- The farm’s work: animals, crops, stock, money, history of corrections.\n- For security: the IP address and time of sign-ins, and failed sign-in attempts.',
  'legal.privacy.why.title': 'What it is used for',
  'legal.privacy.why.body':
    '- Running the farm’s management, even without a network.\n- Proving work and spending: the owner checks the photos and their GPS position before paying.\n- Sending the Sunday report and the monthly accounts to the addresses the owner chose.\n- Protecting accounts from intruders.\n\nNo advertising, no selling of data, no automated decisions about people.',
  'legal.privacy.see.title': 'Who sees it',
  'legal.privacy.see.body':
    '- The owner sees everything about their farm.\n- The manager sees what the day’s work needs; not the dashboard, the bank or the tontine.\n- The viewer reads without changing anything.\n- The admins of {publisher} can access it for support and maintenance.\n\nA farm never sees another farm’s data. The server checks these rules on every request.',
  'legal.privacy.where.title': 'Where it is kept',
  'legal.privacy.where.body':
    'On each person’s phone (to work without a network) and at Cloudflare, in Western Europe. The data therefore leaves Togo or Cameroon.\n\nService providers:\n- Cloudflare: hosting, sending e-mails, reading the weight on the photo of the scale with artificial intelligence (Cloudflare does not use it to train its models).\n- Open-Meteo: receives only the farm’s position for the weather, with no name or other data.',
  'legal.privacy.keep.title': 'For how long',
  'legal.privacy.keep.body':
    '- As long as the farm uses the app. A deleted item stays marked “deleted” in the history of corrections.\n- Weekly backups are kept for one year.\n- Photos downloaded to a phone are cleared with “Clear downloaded files” in Account.\n- When a farm stops, it can receive a copy of its data; the data is then erased, and leaves the backups one year later at the latest.',
  'legal.privacy.safe.title': 'Security',
  'legal.privacy.safe.body':
    'Always an encrypted connection (https), codes kept encrypted, accounts locked after several failed attempts, access by role checked by the server. Also protect your phone with a screen lock and never give your code to anyone.\n\nFingerprint sign-in (optional): the fingerprint stays in the phone and the app never receives it. The server keeps only a key that checks the phone recognised the person. On a shared phone, any fingerprint saved in the phone can open the account.',
  'legal.privacy.rights.title': 'Your rights',
  'legal.privacy.rights.body':
    'In Togo (law no. 2019-014 of 29 October 2019) and in Cameroon (law no. 2024/017 of 23 December 2024), everyone can learn what data concerns them, have it corrected, object to its use and ask for it to be deleted, except what the farm must keep for its accounts.\n\nTo do so, ask your farm’s owner, or write to {contact}. You get an answer within one month at the latest.\n\nIf you disagree, you can complain to the IPDCP (Instance de protection des données à caractère personnel) in Togo, or to the personal data protection authority in Cameroon.',

  'legal.terms.what.title': 'The app',
  'legal.terms.what.body':
    '{publisher} makes the app available to farms to manage livestock, crops, stock, money and staff. It is free for now. If that changes, every farm will be told in advance and remain free to stop.',
  'legal.terms.accounts.title': 'Accounts',
  'legal.terms.accounts.body':
    '- Everyone has their own account. Don’t lend your code.\n- The owner creates their team’s accounts and turns off access for those who leave.\n- What is done with an account is recorded under its name.',
  'legal.terms.data.title': 'The farm’s data',
  'legal.terms.data.body':
    'Each farm remains the owner of its data. {publisher} uses it only to run the app and help the farm. It does not sell it and shows it to no other farm. The farm can ask for a copy of its data at any time.',
  'legal.terms.owner.title': 'What the owner agrees to do',
  'legal.terms.owner.body':
    '- Tell their staff, day labourers, customers and suppliers that their name, phone and what concerns them are recorded, and why.\n- Warn their team that some photos are required and keep the time and GPS position, to prove the work.\n- Record only what is useful to the farm, and not use photos and positions for anything other than the work.\n- Answer people’s requests about their data.',
  'legal.terms.use.title': 'Proper use',
  'legal.terms.use.body': 'Enter accurate information. Don’t try to see another farm’s data or to get around the app’s protections.',
  'legal.terms.limits.title': 'Limits',
  'legal.terms.limits.body':
    'The app works without a network and the data is backed up every week, but {publisher} cannot guarantee it will always be available or free of errors. Alerts and advice (weather, rations, prices, when to sell) are aids: the owner remains responsible for their decisions.',
  'legal.terms.end.title': 'Stopping',
  'legal.terms.end.body':
    'A farm can stop at any time, receive a copy of its data, then ask for it to be erased. {publisher} can turn off an account that abuses the app. These terms may change: the date of the last update is shown at the top of the page.',
};
