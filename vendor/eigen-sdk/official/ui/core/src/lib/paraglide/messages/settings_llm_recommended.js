/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ model: NonNullable<unknown> }} Settings_Llm_RecommendedInputs */

const en_settings_llm_recommended = /** @type {(inputs: Settings_Llm_RecommendedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.model} (recommended)`)
};

const de_settings_llm_recommended = /** @type {(inputs: Settings_Llm_RecommendedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.model} (empfohlen)`)
};

/**
* | output |
* | --- |
* | "{model} (recommended)" |
*
* @param {Settings_Llm_RecommendedInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const settings_llm_recommended = /** @type {((inputs: Settings_Llm_RecommendedInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Llm_RecommendedInputs, { locale?: "en" | "de" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_settings_llm_recommended(inputs)
	return en_settings_llm_recommended(inputs)
});