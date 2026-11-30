import { Stack } from 'expo-router';
import RestaurantsScreen from '../features/student/restaurants/RestaurantsScreen';
import { useRatingSummaries } from '../features/ratings/RatingSummary';
import { callService } from '../services/client';

// RF-04 · Listado de restaurantes, con su calificación (RF-14). La protección por rol está en _layout (guard de estudiante).
export default function RestaurantsRoute() {
  const resumenes = useRatingSummaries(callService);
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <RestaurantsScreen service={callService} resumenes={resumenes} />
    </>
  );
}
