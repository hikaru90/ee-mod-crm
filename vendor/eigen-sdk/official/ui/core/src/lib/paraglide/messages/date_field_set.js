/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_SetInputs */

const en_date_field_set = /** @type {(inputs: Date_Field_SetInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Set`)
};

const de_date_field_set = /** @type {(inputs: Date_Field_SetInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Setzen`)
};

/**
* | output |
* | --- |
* | "Set" |
*
* @param {Date_Field_SetInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_set = /** @type {((inputs?: Date_Field_SetInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_SetInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_set(inputs)
	return en_date_field_set(inputs)
});