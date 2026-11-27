import type { Persisted } from './runtime'
import { karaokeTrip, seedRoutes } from './seed-punggol'
import type { Trip } from './types'

export const seedTrips = (): Trip[] => [
  {
    id: 'office',
    name: 'Office',
    destination: 'Raffles Place',
    arriveBy: '09:00',
    repeat: { kind: 'days', days: [1, 2, 3, 4, 5] },
    packMin: 10,
    weatherAreas: ['Clementi', 'City'],
    legs: [
      { id: 'o1', kind: 'walk', label: 'Walk to bus stop', autoMin: 6 },
      { id: 'o2', kind: 'bus', stopName: 'Clementi Stn', stopCode: '17009', service: '96', autoMin: 12 },
      { id: 'o3', kind: 'mrt', line: 'EWL', from: 'Clementi', to: 'Raffles Place', autoMin: 24 },
      { id: 'o4', kind: 'walk', label: 'Walk to office', autoMin: 5 },
    ],
  },
  {
    id: 'gym',
    name: 'Gym',
    destination: 'ActiveSG Jurong East',
    hours: { open: '07:00', close: '21:00' },
    arriveBy: '19:30',
    repeat: { kind: 'days', days: [2, 4] },
    packMin: 15,
    weatherAreas: ['Clementi', 'Jurong East'],
    legs: [
      { id: 'g1', kind: 'walk', label: 'Walk to bus stop', autoMin: 4 },
      { id: 'g2', kind: 'bus', stopName: 'Blk 352', stopCode: '17171', service: '175', autoMin: 9 },
      { id: 'g3', kind: 'walk', label: 'Walk to gym', autoMin: 3 },
    ],
  },
  {
    id: 'mum',
    name: "Mum's place",
    destination: 'Toa Payoh',
    arriveBy: '12:00',
    repeat: { kind: 'days', days: [0] },
    packMin: 20,
    weatherAreas: ['Clementi', 'Toa Payoh'],
    legs: [
      { id: 'm1', kind: 'walk', label: 'Walk to station', autoMin: 7 },
      { id: 'm2', kind: 'mrt', line: 'NSL', from: 'Jurong East', to: 'Braddell', autoMin: 33 },
      { id: 'm3', kind: 'walk', label: 'Walk to flat', autoMin: 8 },
    ],
  },
]

export const seed = (): Persisted => ({ trips: [...seedTrips(), karaokeTrip()], routes: seedRoutes(), history: [], mode: 'sim' })
