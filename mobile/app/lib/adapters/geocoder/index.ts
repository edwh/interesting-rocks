import type { GeocoderPort, Services } from '@rocks/core/ports'
import { PostcodesGeocoder } from './postcodes'

/** The Places near lookup (postcodes.io) over the app's HTTP port; the services container takes this as `parts.geocoder`. */
export function createGeocoder(deps: Pick<Services, 'http'>): GeocoderPort {
  return new PostcodesGeocoder(deps.http)
}

export { GeocodeError, PostcodesGeocoder } from './postcodes'
