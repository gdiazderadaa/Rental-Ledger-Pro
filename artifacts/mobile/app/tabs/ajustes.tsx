import { View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator, TextInput, Alert } from 'react-native';
import { useState, useEffect } from 'react';
import { api } from '../../lib/api';

interface ExpensesConfig {
  id: number;
  effectiveFrom: string;
  monthlyAmount: number;
}

export default function AjustesScreen() {
  const [expenses, setExpenses] = useState<ExpensesConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({ effectiveFrom: '', monthlyAmount: '' });

  useEffect(() => {
    loadExpenses();
  }, []);

  const loadExpenses = async () => {
    try {
      const res = await api.getExpenses();
      setExpenses(res.data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!form.effectiveFrom || !form.monthlyAmount) {
      Alert.alert('Error', 'Completa todos los campos');
      return;
    }

    try {
      const data = {
        effectiveFrom: form.effectiveFrom,
        monthlyAmount: parseFloat(form.monthlyAmount),
      };

      if (editingId) {
        await api.updateExpense(editingId, data);
      } else {
        await api.createExpense(data);
      }

      await loadExpenses();
      setForm({ effectiveFrom: '', monthlyAmount: '' });
      setShowForm(false);
      setEditingId(null);
    } catch (error) {
      Alert.alert('Error', 'No se pudo guardar');
    }
  };

  const handleDelete = async (id: number) => {
    Alert.alert('Confirmar', '¿Eliminar este período?', [
      { text: 'Cancelar' },
      {
        text: 'Eliminar',
        onPress: async () => {
          try {
            await api.deleteExpense(id);
            await loadExpenses();
          } catch (error) {
            Alert.alert('Error', 'No se pudo eliminar');
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#0f172a" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={styles.addButton}
        onPress={() => {
          setShowForm(!showForm);
          setEditingId(null);
          setForm({ effectiveFrom: '', monthlyAmount: '' });
        }}
      >
        <Text style={styles.addButtonText}>+ Agregar Período</Text>
      </TouchableOpacity>

      {showForm && (
        <View style={styles.form}>
          <Text style={styles.formLabel}>Fecha de inicio (YYYY-MM-DD)</Text>
          <TextInput
            style={styles.input}
            placeholder="2026-01-01"
            value={form.effectiveFrom}
            onChangeText={(text) => setForm({ ...form, effectiveFrom: text })}
          />

          <Text style={styles.formLabel}>Gastos mensuales (€)</Text>
          <TextInput
            style={styles.input}
            placeholder="670.00"
            keyboardType="decimal-pad"
            value={form.monthlyAmount}
            onChangeText={(text) => setForm({ ...form, monthlyAmount: text })}
          />

          <TouchableOpacity style={styles.submitButton} onPress={handleSubmit}>
            <Text style={styles.submitButtonText}>{editingId ? 'Actualizar' : 'Guardar'}</Text>
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        data={expenses}
        keyExtractor={(item) => item.id.toString()}
        renderItem={({ item }) => (
          <View style={styles.expenseCard}>
            <View style={styles.expenseInfo}>
              <Text style={styles.expenseDate}>Desde {item.effectiveFrom}</Text>
              <Text style={styles.expenseAmount}>€{item.monthlyAmount.toFixed(2)} / mes</Text>
            </View>
            <View style={styles.expenseActions}>
              <TouchableOpacity
                onPress={() => {
                  setEditingId(item.id);
                  setForm({
                    effectiveFrom: item.effectiveFrom,
                    monthlyAmount: item.monthlyAmount.toString(),
                  });
                  setShowForm(true);
                }}
              >
                <Text style={styles.actionText}>✎</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => handleDelete(item.id)}>
                <Text style={styles.deleteText}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      />
    </View>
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
  addButton: {
    backgroundColor: '#0f172a',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 16,
  },
  addButtonText: {
    color: 'white',
    fontWeight: '600',
  },
  form: {
    backgroundColor: 'white',
    padding: 16,
    borderRadius: 8,
    marginBottom: 16,
  },
  formLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 4,
    padding: 8,
    marginBottom: 12,
    fontSize: 14,
  },
  submitButton: {
    backgroundColor: '#0f172a',
    padding: 12,
    borderRadius: 4,
    alignItems: 'center',
  },
  submitButtonText: {
    color: 'white',
    fontWeight: '600',
  },
  expenseCard: {
    backgroundColor: 'white',
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  expenseInfo: {
    flex: 1,
  },
  expenseDate: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
  },
  expenseAmount: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 4,
  },
  expenseActions: {
    flexDirection: 'row',
    gap: 12,
  },
  actionText: {
    fontSize: 18,
    color: '#64748b',
  },
  deleteText: {
    fontSize: 18,
    color: '#dc2626',
  },
});
