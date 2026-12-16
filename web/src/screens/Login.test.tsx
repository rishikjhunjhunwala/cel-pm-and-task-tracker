import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test } from 'vitest';
import { AuthProvider } from '../lib/auth';
import { Login } from './Login';

describe('Login', () => {
  test('renders labelled inputs and the no-self-service-reset copy', () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <Login />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Username')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByText('CENTURY EXTRUSIONS LIMITED')).toBeTruthy();
    expect(screen.getByText('Forgot password? Contact the admin.')).toBeTruthy();
    expect(document.body instanceof HTMLElement && typeof window !== 'undefined').toBe(true);
  });
});
