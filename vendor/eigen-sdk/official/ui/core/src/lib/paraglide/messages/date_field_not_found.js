/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Date_Field_Not_FoundInputs */

const en_date_field_not_found = /** @type {(inputs: Date_Field_Not_FoundInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No date found in that. Try “in two weeks” or “3 March”.`)
};

const de_date_field_not_found = /** @type {(inputs: Date_Field_Not_FoundInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Darin steckt kein Datum. Versuch „in zwei Wochen“ oder „3. März“.`)
};

/**
* | output |
* | --- |
* | "No date found in that. Try “in two weeks” or “3 March”." |
*
* @param {Date_Field_Not_FoundInputs} inputs
* @param {{ locale?: "en" | "de" }} options
* @returns {LocalizedString}
*/
export const date_field_not_found = /** @type {((inputs?: Date_Field_Not_FoundInputs, options?: { locale?: "en" | "de" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Date_Field_Not_FoundInputs, { locale?: "en" | "de" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "de") return de_date_field_not_found(inputs)
	return en_date_field_not_found(inputs)
});