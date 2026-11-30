import SearchScreen from '../../features/student/search/SearchScreen';
import { useRatingSummaries } from '../../features/ratings/RatingSummary';
import { callService } from '../../services/client';

// RF-05 · Pestaña Buscar del estudiante: restaurantes y platos, con su calificación (RF-14).
export default function Route() {
  const resumenes = useRatingSummaries(callService);
  return <SearchScreen service={callService} resumenes={resumenes} />;
}
