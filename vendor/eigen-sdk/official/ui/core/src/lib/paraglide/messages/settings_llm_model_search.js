/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Settings_Llm_Model_SearchInputs */

const en_settings_llm_model_search = /** @type {(inputs: Settings_Llm_Model_SearchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Search or type a name`)
};

const de_settings_llm_model_search = /** @type {(inputs: Settings_Llm_Model_SearchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Suchen oder Namen eingeben`)
};

/**
* | output |
* | --- |
* | "Search or type a name" |
*
* @param {Settings_Llm_Model_SearchInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const settings_llm_model_search = /** @type {((inputs?: Settings_Llm_Model_SearchInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Llm_Model_SearchInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_settings_llm_model_search(inputs)
	return en_settings_llm_model_search(inputs)
});