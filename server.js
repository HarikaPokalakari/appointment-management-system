const express = require('express');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'db', 'appointments.db');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error('Failed to connect to SQLite database:', err.message);
  } else {
    console.log('Connected to SQLite database.');
  }
});

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      appointment_date TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      appointment_type TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
});

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date);
}

function isValidTime(time) {
  return /^\d{2}:\d{2}$/.test(time);
}

function normalizeAppointment(payload) {
  return {
    full_name: String(payload.full_name || '').trim(),
    email: String(payload.email || '').trim().toLowerCase(),
    appointment_date: String(payload.appointment_date || '').trim(),
    appointment_time: String(payload.appointment_time || '').trim(),
    appointment_type: String(payload.appointment_type || '').trim(),
    notes: String(payload.notes || '').trim()
  };
}

function validateAppointment(data) {
  const errors = [];

  if (!data.full_name || data.full_name.length < 2) errors.push('Full name must be at least 2 characters long.');
  if (!isValidEmail(data.email)) errors.push('A valid email address is required.');
  if (!isValidDate(data.appointment_date)) errors.push('Appointment date must be in YYYY-MM-DD format.');
  if (!isValidTime(data.appointment_time)) errors.push('Appointment time must be in HH:MM format.');
  if (!data.appointment_type) errors.push('Appointment type is required.');

  const appointmentDateTime = new Date(`${data.appointment_date}T${data.appointment_time}:00`);
  if (Number.isNaN(appointmentDateTime.getTime())) {
    errors.push('Appointment date/time is invalid.');
  } else if (appointmentDateTime < new Date()) {
    errors.push('Appointment must be scheduled in the future.');
  }

  return errors;
}

function checkConflict(date, time, excludeId = null) {
  return new Promise((resolve, reject) => {
    const sql = excludeId
      ? `SELECT id FROM appointments WHERE appointment_date = ? AND appointment_time = ? AND id != ? LIMIT 1`
      : `SELECT id FROM appointments WHERE appointment_date = ? AND appointment_time = ? LIMIT 1`;
    const params = excludeId ? [date, time, excludeId] : [date, time];
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(Boolean(row)));
  });
}

app.get('/api/appointments', (req, res) => {
  db.all(`SELECT id, full_name, email, appointment_date, appointment_time, appointment_type, notes, created_at
          FROM appointments ORDER BY appointment_date ASC, appointment_time ASC`, [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'Failed to fetch appointments.' });
    res.json(rows);
  });
});

app.get('/api/appointments/:id', (req, res) => {
  db.get('SELECT * FROM appointments WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: 'Failed to fetch appointment.' });
    if (!row) return res.status(404).json({ error: 'Appointment not found.' });
    res.json(row);
  });
});

app.post('/api/appointments', async (req, res) => {
  const data = normalizeAppointment(req.body);
  const errors = validateAppointment(data);
  if (errors.length) return res.status(400).json({ errors });

  try {
    if (await checkConflict(data.appointment_date, data.appointment_time)) {
      return res.status(409).json({ error: 'An appointment already exists for this date and time.' });
    }
    db.run(`INSERT INTO appointments (full_name, email, appointment_date, appointment_time, appointment_type, notes)
            VALUES (?, ?, ?, ?, ?, ?)`,
      [data.full_name, data.email, data.appointment_date, data.appointment_time, data.appointment_type, data.notes],
      function(err) {
        if (err) return res.status(500).json({ error: 'Failed to create appointment.' });
        res.status(201).json({ message: 'Appointment created successfully.', appointment: { id: this.lastID, ...data } });
      }
    );
  } catch {
    res.status(500).json({ error: 'Unexpected server error.' });
  }
});

app.put('/api/appointments/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid appointment ID.' });
  const data = normalizeAppointment(req.body);
  const errors = validateAppointment(data);
  if (errors.length) return res.status(400).json({ errors });

  try {
    if (await checkConflict(data.appointment_date, data.appointment_time, id)) {
      return res.status(409).json({ error: 'Another appointment already exists for this date and time.' });
    }
    db.run(`UPDATE appointments
            SET full_name = ?, email = ?, appointment_date = ?, appointment_time = ?, appointment_type = ?, notes = ?
            WHERE id = ?`,
      [data.full_name, data.email, data.appointment_date, data.appointment_time, data.appointment_type, data.notes, id],
      function(err) {
        if (err) return res.status(500).json({ error: 'Failed to update appointment.' });
        if (this.changes === 0) return res.status(404).json({ error: 'Appointment not found.' });
        res.json({ message: 'Appointment updated successfully.' });
      }
    );
  } catch {
    res.status(500).json({ error: 'Unexpected server error.' });
  }
});

app.delete('/api/appointments/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid appointment ID.' });
  db.run('DELETE FROM appointments WHERE id = ?', [id], function(err) {
    if (err) return res.status(500).json({ error: 'Failed to delete appointment.' });
    if (this.changes === 0) return res.status(404).json({ error: 'Appointment not found.' });
    res.json({ message: 'Appointment deleted successfully.' });
  });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, () => console.log(`Server is running on http://localhost:${PORT}`));
