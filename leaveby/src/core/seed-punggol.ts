import type { Leg, SavedRoute, Trip } from './types'

/** Real Google Routes output (Nov 2026) for a Punggol HDB to Teo Heng KTV at The Centrepoint. Edit times in the app; yours win. */
export const PUNGGOL_FROM = '681A Punggol Drive, Singapore'
export const CENTREPOINT_TO = 'The Centrepoint, 176 Orchard Road, Singapore 238843'
const fastLegs: Leg[] = [
  {
    "id": "kf1",
    "kind": "walk",
    "label": "Walk to Oasis LRT",
    "autoMin": 2,
    "map": {
      "min": 2,
      "source": "google",
      "at": 1795752703775,
      "summary": "Google walking steps"
    }
  },
  {
    "id": "kf2",
    "kind": "mrt",
    "line": "LRT",
    "from": "Oasis",
    "to": "Punggol",
    "autoMin": 7,
    "map": {
      "min": 7,
      "source": "google",
      "at": 1795752703775,
      "summary": "4 min ride + 3 min wait"
    }
  },
  {
    "id": "kf3",
    "kind": "walk",
    "label": "Walk to Punggol MRT",
    "autoMin": 1,
    "map": {
      "min": 1,
      "source": "google",
      "at": 1795752703775,
      "summary": "Google walking steps"
    }
  },
  {
    "id": "kf4",
    "kind": "mrt",
    "line": "NEL",
    "from": "Punggol",
    "to": "Dhoby Ghaut",
    "autoMin": 28,
    "map": {
      "min": 28,
      "source": "google",
      "at": 1795752703775,
      "summary": "25 min ride + 3 min wait"
    }
  },
  {
    "id": "kf5",
    "kind": "walk",
    "label": "Walk to destination",
    "autoMin": 9,
    "map": {
      "min": 9,
      "source": "google",
      "at": 1795752703776,
      "summary": "Google walking steps"
    }
  }
] as Leg[]
const busLegs: Leg[] = [
  {
    "id": "kb1",
    "kind": "walk",
    "label": "Walk to Oasis Stn Exit A",
    "autoMin": 2,
    "map": {
      "min": 2,
      "source": "google",
      "at": 1795752703777,
      "summary": "Google walking steps"
    }
  },
  {
    "id": "kb2",
    "kind": "bus",
    "stopName": "Oasis Stn Exit A",
    "stopCode": "65319",
    "service": "50",
    "autoMin": 17,
    "map": {
      "min": 17,
      "source": "google",
      "at": 1795752704746,
      "summary": "10 stops"
    }
  },
  {
    "id": "kb3",
    "kind": "walk",
    "label": "Walk to Sengkang MRT",
    "autoMin": 2,
    "map": {
      "min": 2,
      "source": "google",
      "at": 1795752704746,
      "summary": "Google walking steps"
    }
  },
  {
    "id": "kb4",
    "kind": "mrt",
    "line": "NEL",
    "from": "Sengkang",
    "to": "Dhoby Ghaut",
    "autoMin": 25,
    "map": {
      "min": 25,
      "source": "google",
      "at": 1795752704746,
      "summary": "22 min ride + 3 min wait"
    }
  },
  {
    "id": "kb5",
    "kind": "walk",
    "label": "Walk to destination",
    "autoMin": 9,
    "map": {
      "min": 9,
      "source": "google",
      "at": 1795752704746,
      "summary": "Google walking steps"
    }
  }
] as Leg[]

export const seedRoutes = (): SavedRoute[] => [
  { id: 'route-punggol-lrt', name: 'Punggol home to Teo Heng (LRT + NEL)', from: PUNGGOL_FROM, to: CENTREPOINT_TO, legs: fastLegs, updatedAt: 0 },
  { id: 'route-punggol-bus50', name: 'Punggol home to Teo Heng (Bus 50 + NEL)', from: PUNGGOL_FROM, to: CENTREPOINT_TO, legs: busLegs, updatedAt: 0 },
]

export const karaokeTrip = (): Trip => ({
  id: 'karaoke',
  name: 'Karaoke with friends',
  destination: 'Teo Heng KTV, The Centrepoint #05-09',
  hours: { open: '12:00', close: '23:59' },
  arriveBy: '19:00',
  repeat: { kind: 'once', date: '2026-11-28' },
  packMin: 15,
  weatherAreas: ['Punggol', 'Orchard'],
  routeId: 'route-punggol-lrt',
  legs: JSON.parse(JSON.stringify(fastLegs)) as Leg[],
  alert: { sound: 'arcade', volume: 0.8, softSound: true, floaters: 'hard' },
})
