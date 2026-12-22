/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{ count: NonNullable<unknown> }} Settings_Llm_Model_MoreInputs */

const en_settings_llm_model_more = /** @type {(inputs: Settings_Llm_Model_MoreInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} more. Type to narrow the list.`)
};

const de_settings_llm_model_more = /** @type {(inputs: Settings_Llm_Model_MoreInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} weitere. Tippe, um die Liste einzugrenzen.`)
};

/**
* | output |
* | --- |
* | "{count} more. Type to narrow the list." |
*
* @param {Settings_Llm_Model_MoreInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const settings_llm_model_more = /** @type {((inputs: Settings_Llm_Model_MoreInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Llm_Model_MoreInputs, { locale?: "en" | "de" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_settings_llm_model_more(inputs)
	return en_settings_llm_model_more(inputs)
});