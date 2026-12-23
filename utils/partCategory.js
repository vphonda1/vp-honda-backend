// utils/partCategory.js — HSN और नाम से part की category (frontend की src/utils/partCategory.js की ही copy — दोनों साथ बदलें)
const autoDetectCategory = (hsnCode, description) => {
  const hsn = String(hsnCode || '').trim();
  const desc = String(description || '').toLowerCase();
  if (['27101973', '27101980', '27101990'].includes(hsn)) return 'Consumables';
  if (hsn.startsWith('8421')) return 'Filters';
  if (hsn.startsWith('4016')) return 'Engine';
  if (hsn.startsWith('8799') || hsn.startsWith('8714')) return 'Brakes';
  if (hsn.startsWith('8482')) return 'Bearings';
  if (hsn.startsWith('8536') || hsn.startsWith('8544')) return 'Electrical';
  if (hsn.startsWith('4011') || hsn.startsWith('4013')) return 'Tyres';
  if (hsn.startsWith('8301') || hsn.startsWith('8302')) return 'Body Parts';
  if (hsn.startsWith('8483') || hsn.startsWith('8484')) return 'Engine';
  if (hsn.startsWith('7318') || hsn.startsWith('8791')) return 'Hardware';
  if (hsn.startsWith('8512')) return 'Electrical';
  if (hsn.startsWith('4009') || hsn.startsWith('4005')) return 'Suspension';
  if (desc.includes('oil') || desc.includes('grease') || desc.includes('lubric')) return 'Consumables';
  if (desc.includes('filter')) return 'Filters';
  if (desc.includes('brake') || desc.includes('pad') || desc.includes('shoe')) return 'Brakes';
  if (desc.includes('bearing')) return 'Bearings';
  if (desc.includes('wire') || desc.includes('bulb') || desc.includes('switch') || desc.includes('electric')) return 'Electrical';
  if (desc.includes('tyre') || desc.includes('tube')) return 'Tyres';
  if (desc.includes('gasket') || desc.includes('o-ring') || desc.includes('seal') || desc.includes('washer')) return 'Engine';
  if (desc.includes('spring') || desc.includes('shock') || desc.includes('fork')) return 'Suspension';
  if (desc.includes('cover') || desc.includes('panel') || desc.includes('guard') || desc.includes('plate')) return 'Body Parts';
  if (desc.includes('bolt') || desc.includes('nut') || desc.includes('screw') || desc.includes('clip')) return 'Hardware';
  if (desc.includes('chain') || desc.includes('sprocket')) return 'Transmission';
  if (desc.includes('carbur') || desc.includes('piston') || desc.includes('valve') || desc.includes('cylinder')) return 'Engine';
  return 'Other';
};

module.exports = { autoDetectCategory };
