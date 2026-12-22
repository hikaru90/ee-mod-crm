/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ model: NonNullable<unknown> }} Settings_Llm_Model_UseInputs */

const en_settings_llm_model_use = /** @type {(inputs: Settings_Llm_Model_UseInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Use “${i?.model}”`)
};

const de_settings_llm_model_use = /** @type {(inputs: Settings_Llm_Model_UseInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`„${i?.model}“ verwenden`)
};

/**
* | output |
* | --- |
* | "Use “{model}”" |
*
* @param {Settings_Llm_Model_UseInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const settings_llm_model_use = /** @type {((inputs: Settings_Llm_Model_UseInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Llm_Model_UseInputs, { locale?: "en" | "de" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_settings_llm_model_use(inputs)
	return en_settings_llm_model_use(inputs)
});