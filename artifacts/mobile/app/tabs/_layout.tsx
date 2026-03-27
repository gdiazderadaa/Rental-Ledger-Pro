import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { View, StyleSheet } from 'react-native';
import ReservasScreen from './reservas';
import ResumenScreen from './resumen';
import AjustesScreen from './ajustes';

const Tab = createBottomTabNavigator();

export default function TabsLayout() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: true,
        tabBarActiveTintColor: '#0f172a',
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: { paddingVertical: 8, height: 70 },
      }}
    >
      <Tab.Screen
        name="reservas"
        component={ReservasScreen}
        options={{ title: 'Reservas', headerTitle: 'Mis Reservas' }}
      />
      <Tab.Screen
        name="resumen"
        component={ResumenScreen}
        options={{ title: 'Resumen', headerTitle: 'Resumen Financiero' }}
      />
      <Tab.Screen
        name="ajustes"
        component={AjustesScreen}
        options={{ title: 'Ajustes', headerTitle: 'Ajustes' }}
      />
    </Tab.Navigator>
  );
}
