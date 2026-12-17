import { Login } from '../components/login';
import { Stack } from 'expo-router';

export default function WebLayout() {
  return <Login><Stack screenOptions={{ headerShown: false }} /></Login>;
}
