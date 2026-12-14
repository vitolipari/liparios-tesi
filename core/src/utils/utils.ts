import moment from "moment";

export const getLastElementOr = (final: any, current: any) => current;

export const requireEnvironmentVariable = (
	name: string
): string => {
	const value = process.env[name]?.trim();
	
	if (!value) {
		throw new Error(
			`Variabile d'ambiente obbligatoria non configurata: ${name}`
		);
	}
	
	return value;
};

export const asArray = <T>(value: T | T[] | undefined): T[] => {
	if (value === undefined) {
		return [];
	}
	
	return Array.isArray(value) ? value : [value];
};


export const decodeCharacterReferences = (value: string): string => (
	value
		.replace(/&#x([0-9a-f]+);/gi, (reference, code: string) => {
			const codePoint = Number.parseInt(code, 16);
			return codePoint <= 0x10FFFF ? String.fromCodePoint(codePoint) : reference;
		})
		.replace(/&#(\d+);/g, (reference, code: string) => {
			const codePoint = Number.parseInt(code, 10);
			return codePoint <= 0x10FFFF ? String.fromCodePoint(codePoint) : reference;
		})
		.replaceAll("&quot;", "\"")
		.replaceAll("&apos;", "'")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&")
);

export const normalizedXmlText = (value: unknown): string | null => {
	if (typeof value === "string" || typeof value === "number") {
		const text = decodeCharacterReferences(String(value)).trim();
		return text.length > 0 ? text : null;
	}
	
	if (value && typeof value === "object" && "#text" in value) {
		return normalizedXmlText((value as {"#text"?: unknown})["#text"]);
	}
	
	return null;
};


export const optionalString = (value: unknown): string | null => {
	if (typeof value !== "string") return null;
	const normalized = value.trim();
	return normalized.length > 0 ? normalized : null;
};

export const canonicalMac = (value: string): string | null => {
	const compact = value.replace(/[^0-9a-f]/gi, "").toUpperCase();
	if (!/^[0-9A-F]{12}$/.test(compact)) return null;
	return compact.match(/.{2}/g)!.join(":");
};



export const isRecord = (value: unknown): value is Record<string, unknown> => (
	typeof value === 'object'
	&& value !== null
	&& !Array.isArray(value)
);


export const log = (...data: any[]) => {
	// let log: string = moment().format('YYYY-MM-DD HH:mm:ss');
	// log += " ";
	// data.forEach((item) => log += ' '+ JSON.stringify(item));
	// console.log(log);
	console.log(`[${ moment().format('YYYY-MM-DD HH:mm:ss.SSS') }]`, ...data);
};
