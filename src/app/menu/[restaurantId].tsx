import { Stack, useLocalSearchParams } from 'expo-router';
import MenuScreen from '../../features/student/menu/MenuScreen';
import { menuService } from '../../features/student/menu/menuService';
import RestaurantRatings from '../../features/ratings/RestaurantRatings';
import { RatingSummary, useRatingSummaries } from '../../features/ratings/RatingSummary';
import { callService } from '../../services/client';

// RF-06 · Menú del restaurante, con su calificación y sus opiniones (RF-14). La protección por rol está en _layout (guard de estudiante).
export default function MenuRoute() {
  const { restaurantId } = useLocalSearchParams<{ restaurantId: string }>();
  const resumenes = useRatingSummaries(callService);
  return <>
    <Stack.Screen options={{ headerShown: false }} />
    <MenuScreen key={String(restaurantId)} restaurantId={String(restaurantId)} service={menuService}
      resumen={<RatingSummary resumen={resumenes[String(restaurantId)]} />}
      opiniones={<RestaurantRatings restaurantId={String(restaurantId)} service={callService} title={null} />} />
  </>;
}
