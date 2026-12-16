export const HOST_REGEX = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;
export const DEVICE_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,31}$/;
export const CISCO_NAME_REGEX = /^[A-Za-z][A-Za-z0-9-_]{0,30}$/;
export const INTERFACE_NAME_REGEX = /^[A-Za-z][A-Za-z-]*\s?\d+(?:\/\d+)*(?:\.\d+)?$/;
export const DOMAIN_NAME_REGEX = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

export const DANGEROUS_COMMAND_REGEX =
  /^\s*(rel|eras|del|form|wr\w*\s+er|clea|copy|deb|squ|boot|config\w*\s+(rep|mem|net)|confreg|license|archive)/i;

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function parseIpv4Octets(value: string): readonly [number, number, number, number] | null {
  const trimmed = value.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    if (part.length > 1 && part.startsWith('0')) {
      return null;
    }
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) {
      return null;
    }
    octets.push(num);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

export function validateIpv4(value: unknown, label: string): string {
  const str = String(value ?? '').trim();
  if (!parseIpv4Octets(str)) {
    throw new ValidationError(
      `« ${label} » : « ${str} » n'est pas une adresse IP valide (exemple : 192.168.1.1).`,
    );
  }
  return str;
}

export function validateSubnetMask(value: unknown, label: string): string {
  const str = String(value ?? '').trim();
  const octets = parseIpv4Octets(str);
  if (!octets) {
    throw new ValidationError(
      `« ${label} » : « ${str} » n'est pas un masque valide (exemple : 255.255.255.0).`,
    );
  }
  const maskInt =
    (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
  // A valid IPv4 subnet mask has contiguous 1s followed by contiguous 0s.
  const inverted = (~maskInt) >>> 0;
  if (((inverted + 1) & inverted) !== 0) {
    throw new ValidationError(
      `« ${label} » : « ${str} » n'est pas un masque de sous-réseau contigu valide (exemple : 255.255.255.0).`,
    );
  }
  return str;
}

export function subnetToWildcard(mask: string): string {
  const octets = parseIpv4Octets(mask);
  if (!octets) {
    throw new ValidationError(`Masque invalide : ${mask}`);
  }
  return octets.map((octet) => String(255 - octet)).join('.');
}

export function networkAddressOf(ip: string, mask: string): string {
  const ipOctets = parseIpv4Octets(ip);
  const maskOctets = parseIpv4Octets(mask);
  if (!ipOctets || !maskOctets) {
    throw new ValidationError(`Adresse IP ou masque invalide : ${ip} / ${mask}`);
  }
  return [
    ipOctets[0] & maskOctets[0],
    ipOctets[1] & maskOctets[1],
    ipOctets[2] & maskOctets[2],
    ipOctets[3] & maskOctets[3],
  ].join('.');
}

function isPureAscii(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    if (str.charCodeAt(i) > 127) {
      return false;
    }
  }
  return true;
}

export function validateCiscoText(
  value: unknown,
  label: string,
  maxLen = 80,
  allowEmpty = true,
): string {
  const str = String(value ?? '').trim();
  if (!str && !allowEmpty) {
    throw new ValidationError(`« ${label} » est obligatoire.`);
  }
  if (str.length > maxLen) {
    throw new ValidationError(`« ${label} » est trop long (${maxLen} caractères maximum).`);
  }
  // Reject control chars, ?, and quotes which break Cisco CLI line parsing.
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || str[i] === '?' || str[i] === '"') {
      throw new ValidationError(
        `« ${label} » ne doit pas contenir de point d'interrogation, de guillemets ni de retour à la ligne.`,
      );
    }
  }
  if (!isPureAscii(str)) {
    throw new ValidationError(
      `« ${label} » : évitez les accents et caractères spéciaux (les appareils Cisco ne les gèrent pas).`,
    );
  }
  return str;
}

export function validateCiscoName(value: unknown, label: string): string {
  const str = String(value ?? '').trim();
  if (!CISCO_NAME_REGEX.test(str)) {
    throw new ValidationError(
      `« ${label} » : utilisez seulement des lettres, chiffres et tirets, sans espace, en commençant par une lettre (exemple : Routeur-Maison).`,
    );
  }
  return str;
}

export function validateCiscoPassword(
  value: unknown,
  label: string,
  minLen = 1,
  maxLen = 25,
): string {
  const str = String(value ?? '');
  if (str.length < minLen || str.length > maxLen) {
    throw new ValidationError(
      `« ${label} » doit faire entre ${minLen} et ${maxLen} caractères.`,
    );
  }
  if (/[\s?"]/.test(str)) {
    throw new ValidationError(
      `« ${label} » ne doit contenir ni espace, ni « ? », ni guillemets.`,
    );
  }
  if (!isPureAscii(str)) {
    throw new ValidationError(`« ${label} » : évitez les accents.`);
  }
  return str;
}

export function validateInterfaceName(value: unknown, label = 'Port'): string {
  const str = String(value ?? '').trim();
  if (!INTERFACE_NAME_REGEX.test(str)) {
    throw new ValidationError(`« ${label} » : choisissez un port valide.`);
  }
  return str;
}

export function validateVlanId(value: unknown, label = 'VLAN', allowDefault = true): number {
  const num = Number(value);
  if (!Number.isInteger(num)) {
    throw new ValidationError(`« ${label} » doit être un numéro (de 2 à 1001).`);
  }
  const min = allowDefault ? 1 : 2;
  if (num < min || num > 1001 || (num >= 1002 && num <= 1005)) {
    throw new ValidationError(`« ${label} » doit être compris entre ${min} et 1001.`);
  }
  return num;
}

export function isTruthyParam(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on' || value === '1' || value === 1 || value === 'yes';
}
