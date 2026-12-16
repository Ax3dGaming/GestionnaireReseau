import { BookOpen, Cable, RotateCcw, Shield } from 'lucide-react';

export function HelpPage() {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Aide & Guide de démarrage</h1>
            <p className="text-sm text-slate-500">
              Procédure simple pour connecter et configurer votre Cisco 1921 et votre switch 28 ports.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-base font-bold text-slate-900">
            <Cable className="h-5 w-5 text-blue-600" /> 1. Première configuration (câble console)
          </div>
          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-slate-700">
            <li>
              Dans <b>Paramètres</b>, désactivez le <b>Mode démonstration</b>.
            </li>
            <li>
              Branchez le câble console (RJ-45 bleu / USB vers console) sur le port <b>CONSOLE</b> de l&apos;appareil, puis fermez PuTTY s&apos;il est ouvert.
            </li>
            <li>
              Choisissez la méthode <b>Câble console (port COM)</b> et cliquez sur <b>Détecter</b>.
            </li>
            <li>
              Sur le <b>Routeur Cisco 1921</b> (Réglages rapides) : définissez le <b>Nom</b>, les <b>Mots de passe</b>, puis l&apos;<b>Adresse IP</b> du port <code>Gi0/0</code> (ex. <code>192.168.1.1 / 255.255.255.0</code>).
            </li>
            <li>
              Sur le <b>Switch</b> (Réglages rapides) : définissez les <b>Mots de passe</b> (4 à 8 caractères sur Catalyst 1900) puis l&apos;<b>Adresse IP du switch</b> (ex. <code>192.168.1.2</code>, passerelle <code>192.168.1.1</code>).
            </li>
            <li>
              Reliez le routeur au switch (port Gigabit 25 ou 26) et le PC au switch, puis repassez les appareils en <b>Telnet</b> ou <b>SSH</b> dans Paramètres.
            </li>
          </ol>
        </div>

        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="mb-3 flex items-center gap-2 text-base font-bold text-slate-900">
              <RotateCcw className="h-5 w-5 text-amber-600" /> 2. Comparer et restaurer une sauvegarde
            </div>
            <p className="text-sm leading-relaxed text-slate-700">
              Dans <b>Sauvegardes</b>, cliquez sur <b>Diff</b> pour comparer une archive à la configuration en direct ou à une autre date. Le bouton <b>Restaurer</b> affiche d&apos;abord la liste exacte des commandes Cisco qui seront renvoyées et crée une sauvegarde de sécurité avant d&apos;appliquer.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="mb-3 flex items-center gap-2 text-base font-bold text-slate-900">
              <Shield className="h-5 w-5 text-emerald-600" /> 3. Sécurité & Accès réseau local (LAN)
            </div>
            <p className="text-sm leading-relaxed text-slate-700">
              Par défaut, l&apos;application est strictement accessible depuis ce PC (<code>localhost</code>) et protège les mots de passe Cisco avec Windows DPAPI. Pour piloter depuis un téléphone ou un autre PC du LAN, activez l&apos;option dédiée dans <b>Paramètres</b> avec un mot de passe d&apos;au moins 8 caractères.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="mb-4 text-base font-bold text-slate-900">Petit lexique réseau</h2>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
          <div className="rounded-xl bg-slate-50 p-3.5">
            <dt className="font-semibold text-slate-900">VLAN</dt>
            <dd className="mt-1 text-xs text-slate-600">
              Réseau virtuel qui isole des ports entre eux sur un même switch (ex. Bureaux, Caméras, Invités).
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <dt className="font-semibold text-slate-900">DHCP</dt>
            <dd className="mt-1 text-xs text-slate-600">
              Service qui attribue automatiquement une adresse IP aux PC et téléphones qui se branchent.
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <dt className="font-semibold text-slate-900">NAT</dt>
            <dd className="mt-1 text-xs text-slate-600">
              Partage de connexion permettant aux appareils du réseau local de sortir sur Internet via la box.
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <dt className="font-semibold text-slate-900">SSH / Telnet</dt>
            <dd className="mt-1 text-xs text-slate-600">
              Protocoles de gestion à distance. SSH chiffre les échanges (recommandé sur le 1921) ; le Catalyst 1900 utilise uniquement Telnet.
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <dt className="font-semibold text-slate-900">Mode Enable</dt>
            <dd className="mt-1 text-xs text-slate-600">
              Mode administrateur Cisco (invite <code>#</code>) requis pour lire la configuration complète ou effectuer des modifications.
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50 p-3.5">
            <dt className="font-semibold text-slate-900">SFP (ports 27 & 28)</dt>
            <dd className="mt-1 text-xs text-slate-600">
              Emplacements modulaires accueillant un module fibre optique ou cuivre Gigabit pour les liaisons rapides entre switchs.
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
