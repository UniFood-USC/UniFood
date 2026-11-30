import { RoleTabs } from '../../components/RoleTabs';

export default function AdminLayout() {
  return <RoleTabs tabs={[
    { name: 'index', title: 'Usuarios', icon: 'users', header: false },
    { name: 'restaurants', title: 'Restaurantes', icon: 'shopping-bag', header: false },
    { name: 'orders', title: 'Pedidos', icon: 'clipboard' },
    { name: 'report', title: 'Reporte', icon: 'bar-chart-2' },
    { name: 'promotions', title: 'Promociones', icon: 'tag' },
    { name: 'reports', title: 'Reportes', icon: 'bar-chart-2', header: false },
    { name: 'profile', title: 'Perfil', icon: 'user' },
  ]} />;
}
