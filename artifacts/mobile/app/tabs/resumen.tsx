import { View, Text, FlatList, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

interface SummaryData {
  totalGross: number;
  totalPlatformFees: number;
  totalNet: number;
  totalCleaningCosts: number;
  byPlatform: Record<string, { gross: number; fees: number; net: number; count: number }>;
}

export default function ResumenScreen() {
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [year] = useState(new Date().getFullYear());

  useEffect(() => {
    loadSummary();
  }, [year]);

  const loadSummary = async () => {
    try {
      const res = await api.getYearSummary(year, true);
      setSummary(res.data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#0f172a" />
      </View>
    );
  }

  if (!summary) {
    return (
      <View style={styles.center}>
        <Text>Error cargando resumen</Text>
      </View>
    );
  }

  const beneficio = summary.totalNet - summary.totalCleaningCosts;

  return (
    <ScrollView style={styles.container}>
      <View style={styles.kpiGrid}>
        <View style={styles.kpi}>
          <Text style={styles.kpiLabel}>Bruto</Text>
          <Text style={styles.kpiValue}>€{summary.totalGross.toFixed(0)}</Text>
        </View>
        <View style={styles.kpi}>
          <Text style={styles.kpiLabel}>IVA</Text>
          <Text style={[styles.kpiValue, styles.negative]}>-€{summary.totalPlatformFees.toFixed(0)}</Text>
        </View>
        <View style={styles.kpi}>
          <Text style={styles.kpiLabel}>Neto</Text>
          <Text style={styles.kpiValue}>€{summary.totalNet.toFixed(0)}</Text>
        </View>
        <View style={styles.kpi}>
          <Text style={styles.kpiLabel}>Limpieza</Text>
          <Text style={[styles.kpiValue, styles.negative]}>-€{summary.totalCleaningCosts.toFixed(0)}</Text>
        </View>
      </View>

      <View style={styles.beneficioCard}>
        <Text style={styles.beneficioLabel}>Beneficio Neto</Text>
        <Text style={styles.beneficioValue}>€{beneficio.toFixed(0)}</Text>
      </View>

      <Text style={styles.sectionTitle}>Por Plataforma</Text>
      {Object.entries(summary.byPlatform).map(([platform, data]) => (
        <View key={platform} style={styles.platformCard}>
          <Text style={styles.platformName}>{platform.charAt(0).toUpperCase() + platform.slice(1)}</Text>
          <Text style={styles.platformStat}>Bruto: €{data.gross.toFixed(0)}</Text>
          <Text style={styles.platformStat}>IVA: -€{data.fees.toFixed(0)}</Text>
          <Text style={styles.platformStat}>Neto: €{data.net.toFixed(0)}</Text>
          <Text style={styles.platformCount}>{data.count} reservas</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
    padding: 12,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  kpiGrid: {
    display: 'flex',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  kpi: {
    width: '48%',
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  kpiLabel: {
    fontSize: 12,
    color: '#64748b',
    marginBottom: 4,
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#0f172a',
  },
  negative: {
    color: '#dc2626',
  },
  beneficioCard: {
    backgroundColor: '#10b981',
    padding: 16,
    borderRadius: 8,
    marginBottom: 16,
  },
  beneficioLabel: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.7)',
  },
  beneficioValue: {
    fontSize: 24,
    fontWeight: 'bold',
    color: 'white',
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#0f172a',
    marginBottom: 8,
  },
  platformCard: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  platformName: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#0f172a',
    marginBottom: 8,
  },
  platformStat: {
    fontSize: 12,
    color: '#64748b',
    marginBottom: 4,
  },
  platformCount: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 4,
  },
});
