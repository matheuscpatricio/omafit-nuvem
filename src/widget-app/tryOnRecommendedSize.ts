/**
 * Paridade com `calculateRecommendedSize` em `omafit-widget/src/components/TryOnWidget.tsx`
 * (lógica extraída como função pura — sem setState).
 */

import type { CollectionType } from "./tryonParity";
import { estimateBody } from "../measurement/engine";
import { recommendSize, type SizeRecommendation } from "../measurement/recommend";
import { resolveBodyLengthReference } from "./utils/bodyLengthReference";

export type TryOnChartRow = {
	size: string;
	peito?: string;
	chest?: string;
	busto?: string;
	cintura?: string;
	waist?: string;
	quadril?: string;
	hip?: string;
	comprimento?: string;
	length?: string;
	ombro?: string;
	shoulder?: string;
};

export type TryOnMeasurementsInput = {
	height: number;
	weight: number;
	bodyTypeIndex: number;
	fitIndex: number;
	gender: string;
	chest?: number;
	waist?: number;
	hip?: number;
	shoulder?: number;
	legLength?: number;
	ageYears?: number | null;
	photo_used?: boolean;
	measurement_method?: string;
	uncertainty_cm?: Partial<Record<"chest" | "waist" | "hip" | "shoulder", number>>;
	retake_message?: string | null;
};

export type TryOnRecommendedSizeResult = {
	size: string;
	measurements: {
		chest: number;
		waist: number;
		hip: number;
		shoulder: number;
	};
	matchScore: number;
	finalConfidence: number;
	confidenceLevel: "high" | "medium" | "low";
	recommendation: SizeRecommendation;
};

type ApiChartLike = {
	collection_type: CollectionType;
	collection_elasticity: "structured" | "light_flex" | "flexible" | "high_elasticity" | "";
	measurement_refs: string[];
	sizes: Array<{ size: string; [key: string]: string }>;
};

/** Converte linhas da API Nuvemshop para o formato esperado pelo parser do TryOnWidget. */
export function mapApiChartToTryOnRows(chart: ApiChartLike): TryOnChartRow[] {
	return chart.sizes.map((row) => {
		const entry: TryOnChartRow = { size: String(row.size || "") };
		const refs = chart.measurement_refs || [];

		const assignByRef = (ref: string, raw: string) => {
			const key = ref.trim().toLowerCase();
			if (key === "peito" || key === "busto" || key === "chest") {
				entry.peito = raw;
				entry.chest = raw;
				entry.busto = raw;
			} else if (key === "cintura" || key === "waist") {
				entry.cintura = raw;
				entry.waist = raw;
			} else if (key === "quadril" || key === "hip" || key === "hips") {
				entry.quadril = raw;
				entry.hip = raw;
			} else if (key === "ombro" || key === "shoulder") {
				entry.ombro = raw;
				entry.shoulder = raw;
			} else if (key === "comprimento" || key === "length") {
				entry.comprimento = raw;
				entry.length = raw;
			}
		};

		for (let i = 0; i < refs.length; i += 1) {
			const ref = refs[i];
			const direct = row[ref];
			const indexed = row[`medida${i + 1}`] ?? row[`medida_${i + 1}`];
			const raw = direct !== undefined && direct !== "" ? String(direct) : String(indexed ?? "");
			if (raw.trim() !== "") assignByRef(ref, raw);
		}

		for (const key of Object.keys(row)) {
			if (key === "size") continue;
			const lower = key.toLowerCase();
			const val = String(row[key] ?? "");
			if (!val.trim()) continue;
			assignByRef(lower, val);
		}

		return entry;
	});
}

export function calculateTryOnRecommendedSize(
	measurements: TryOnMeasurementsInput,
	chart: TryOnChartRow[],
	options: {
		collectionType: CollectionType;
		collectionElasticity: ApiChartLike["collection_elasticity"];
		measurementWeights: Record<string, number>;
		locale?: "pt" | "es" | "en";
	},
): TryOnRecommendedSizeResult | null {
	if (!chart?.length) return null;

	const height = Number(measurements.height) || 0;
	const weight = Number(measurements.weight) || 0;
	const gender = measurements.gender === "female" ? "female" : "male";
	const photoUsed =
		Boolean(measurements.photo_used) ||
		measurements.measurement_method === "photo+imc" ||
		(Number(measurements.chest) > 0 && Number(measurements.waist) > 0 && Number(measurements.hip) > 0);
	const estimate = estimateBody({
		heightCm: height > 0 ? height : 170,
		weightKg: weight > 0 ? weight : 70,
		gender,
		ageYears: typeof measurements.ageYears === "number" ? measurements.ageYears : null,
		bodyTypeIndex: measurements.bodyTypeIndex,
	});
	if (photoUsed) {
		const uncertainty = measurements.uncertainty_cm || {};
		estimate.method = "photo+imc";
		estimate.photoUsed = true;
		const take = (key: "chest" | "waist" | "hip" | "shoulder", value: number | undefined) => {
			if (!(Number(value) > 0)) return;
			estimate.measurements[key] = {
				cm: Number(value),
				uncertaintyCm:
					Number(uncertainty[key]) > 0 ? Number(uncertainty[key]) : estimate.measurements[key].uncertaintyCm,
			};
		};
		take("chest", measurements.chest);
		take("waist", measurements.waist);
		take("hip", measurements.hip);
		take("shoulder", measurements.shoulder);
	}
	const lengthRef = resolveBodyLengthReference({
		heightCm: height > 0 ? height : estimate.heightCm,
		gender,
		collectionType: options.collectionType || "upper",
		legLengthCm: Number(measurements.legLength) > 0 ? Number(measurements.legLength) : undefined,
	});
	const recommendation = recommendSize({
		estimate,
		chart,
		fitIndex: measurements.fitIndex,
		elasticity: options.collectionElasticity,
		weights: options.measurementWeights,
		length: { cm: lengthRef.valueCm, uncertaintyCm: Math.max(3, lengthRef.valueCm * 0.08) },
		locale: options.locale || "pt",
		bustLabel: gender === "female",
		photoAttemptFailed: Boolean(measurements.retake_message) && !photoUsed,
	});
	const probability = recommendation.probabilities[0]?.probability ?? 0;
	return {
		size: recommendation.mode === "single" ? recommendation.primarySize || "" : "",
		measurements: {
			chest: estimate.measurements.chest.cm,
			waist: estimate.measurements.waist.cm,
			hip: estimate.measurements.hip.cm,
			shoulder: estimate.measurements.shoulder.cm,
		},
		matchScore: probability * 100,
		finalConfidence: probability * 100,
		confidenceLevel: recommendation.mode === "single" ? "high" : recommendation.mode === "between" ? "medium" : "low",
		recommendation,
	};
}
