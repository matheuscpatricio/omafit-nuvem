import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname } from "path";

function readAll(filePath) {
	try {
		const parsed = JSON.parse(readFileSync(filePath, "utf8"));
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
	} catch (_error) {
		return {};
	}
}

function writeAll(filePath, data) {
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(filePath, JSON.stringify(data));
}

export function listPrivacyExportsForStore(filePath, storeId, limit = 5) {
	const rows = readAll(filePath)[String(storeId || "")];
	return (Array.isArray(rows) ? rows : []).slice(0, limit);
}

export function savePrivacyExport(filePath, storeId, entry, limit = 20) {
	const key = String(storeId || "").trim();
	if (!key) return [];
	const all = readAll(filePath);
	const current = Array.isArray(all[key]) ? all[key] : [];
	const requestId = String(entry?.requestId || "");
	const next = [
		entry,
		...current.filter((row) => !requestId || String(row?.requestId || "") !== requestId),
	].slice(0, limit);
	all[key] = next;
	writeAll(filePath, all);
	return next;
}

export function clearPrivacyExports(filePath, storeId) {
	const key = String(storeId || "").trim();
	if (!key) return;
	const all = readAll(filePath);
	if (!Object.prototype.hasOwnProperty.call(all, key)) return;
	delete all[key];
	writeAll(filePath, all);
}
