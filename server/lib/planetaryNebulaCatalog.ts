/**
 * Planetary Nebulas — every planetary nebula in the Messier, NGC and IC catalogs that the Nebulis catalog types as one: 130
 * objects, in catalog order (Messier, then NGC, then IC). The bright, compact planetaries that Abell's list of large faint ones
 * leaves out: the Dumbbell, the Ring, the Helix, the Cat's Eye, the Saturn, the Eskimo. Abell planetaries that also carry an NGC or
 * IC number (NGC 6742, NGC 7076, IC 972, IC 1454) are on both boards, as M objects are on Messier and Caldwell.
 *
 * Built from server/data/dso-catalog.json (typeCode PN, id M/NGC/IC) on 2026-12-14; tests/backend/catalogPrograms.test.ts checks
 * that every id still resolves and is still a planetary nebula.
 */
export const PLANETARY_NEBULA_IDS: readonly string[] = [
  'M27', 'M57', 'M76', 'M97', 'NGC40', 'NGC246', 'NGC1360', 'NGC1501',
  'NGC1514', 'NGC1535', 'NGC2022', 'NGC2242', 'NGC2346', 'NGC2371', 'NGC2392', 'NGC2438',
  'NGC2440', 'NGC2452', 'NGC2610', 'NGC2792', 'NGC2818', 'NGC2867', 'NGC2899', 'NGC3132',
  'NGC3195', 'NGC3211', 'NGC3242', 'NGC3699', 'NGC3918', 'NGC4071', 'NGC4361', 'NGC5189',
  'NGC5307', 'NGC5315', 'NGC5844', 'NGC5873', 'NGC5882', 'NGC5979', 'NGC6026', 'NGC6058',
  'NGC6072', 'NGC6153', 'NGC6210', 'NGC6302', 'NGC6309', 'NGC6326', 'NGC6337', 'NGC6369',
  'NGC6439', 'NGC6445', 'NGC6537', 'NGC6543', 'NGC6563', 'NGC6565', 'NGC6567', 'NGC6572',
  'NGC6578', 'NGC6620', 'NGC6629', 'NGC6644', 'NGC6741', 'NGC6742', 'NGC6751', 'NGC6765',
  'NGC6772', 'NGC6778', 'NGC6781', 'NGC6790', 'NGC6803', 'NGC6804', 'NGC6807', 'NGC6813',
  'NGC6818', 'NGC6826', 'NGC6833', 'NGC6842', 'NGC6852', 'NGC6879', 'NGC6881', 'NGC6884',
  'NGC6886', 'NGC6891', 'NGC6894', 'NGC6905', 'NGC7008', 'NGC7009', 'NGC7026', 'NGC7027',
  'NGC7048', 'NGC7076', 'NGC7094', 'NGC7139', 'NGC7293', 'NGC7354', 'NGC7662', 'IC289',
  'IC351', 'IC418', 'IC972', 'IC1266', 'IC1295', 'IC1297', 'IC1454', 'IC1747',
  'IC2003', 'IC2149', 'IC2165', 'IC2448', 'IC2501', 'IC2553', 'IC2621', 'IC3568',
  'IC4191', 'IC4406', 'IC4593', 'IC4599', 'IC4634', 'IC4637', 'IC4642', 'IC4663',
  'IC4670', 'IC4673', 'IC4699', 'IC4732', 'IC4776', 'IC4846', 'IC4997', 'IC5117',
  'IC5148', 'IC5217',
];
